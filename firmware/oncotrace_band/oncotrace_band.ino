
#include <bluefruit.h>
#include <Adafruit_LittleFS.h>
#include <InternalFileSystem.h>

using namespace Adafruit_LittleFS_Namespace;

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------
#define FW_VERSION          1
#define DEBOUNCE_MS         40       // E-02: 30-50 ms, tune on the real button
#define MAX_EVENTS          32       // ring buffer in RAM, mirrored to flash
#define QUEUE_FILE          "/onco.q"
#define ADV_NAME            "OncoTrace Band"
#define FEEDBACK_MOTOR_MS   120
#define FEEDBACK_LED_MS     300
#define REQUIRE_BONDING     1        // 1 = time/ack writes need an encrypted (bonded) link

#define BUTTON_PIN          D1
#define MOTOR_PIN           D2
#define LED_PIN             D3

#define SERVICE_UUID        "4f4e434f-5452-4143-4500-000000000001"
#define EVENT_UUID          "4f4e434f-5452-4143-4500-000000000002"
#define ACK_UUID            "4f4e434f-5452-4143-4500-000000000003"
#define TIME_UUID           "4f4e434f-5452-4143-4500-000000000004"
#define STATUS_UUID         "4f4e434f-5452-4143-4500-000000000005"

#define EV_PRESS            0x01
#define EV_BOOT             0x10
#define FLAG_UNSYNC         0x01

#if REQUIRE_BONDING
  #define WRITE_PERM SECMODE_ENC_NO_MITM
#else
  #define WRITE_PERM SECMODE_OPEN
#endif

// ---------------------------------------------------------------------------
// BLE
// ---------------------------------------------------------------------------
BLEService        bandService(BLEUuid(SERVICE_UUID));
BLECharacteristic eventChar(BLEUuid(EVENT_UUID));
BLECharacteristic ackChar(BLEUuid(ACK_UUID));
BLECharacteristic timeChar(BLEUuid(TIME_UUID));
BLECharacteristic statusChar(BLEUuid(STATUS_UUID));

// ---------------------------------------------------------------------------
// Event queue (12-byte packets, exactly the BLE packet)
// ---------------------------------------------------------------------------
uint8_t  queueData[MAX_EVENTS][12];
uint8_t  queueCount = 0;
uint16_t nextSeq = 1;
bool     queueFull = false;

// Stop-and-wait notification state: resend the queue head after 250 ms if the
// app has not acknowledged it yet.
uint16_t lastAttemptSeq = 0;
uint32_t lastAttemptMs = 0;

// Timebase: Unix seconds set by the phone. Until then, t = seconds since boot.
bool     timeSynced = false;
uint32_t epochAtSync = 0;
uint32_t millisAtSync = 0;

// Button state
volatile bool buttonIRQ = false;
bool buttonHeld = false;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
void write16(uint8_t *p, uint16_t v) {
  p[0] = v & 0xff;
  p[1] = (v >> 8) & 0xff;
}

uint16_t read16(const uint8_t *p) {
  return (uint16_t)p[0] | ((uint16_t)p[1] << 8);
}

void write32(uint8_t *p, uint32_t v) {
  p[0] = v & 0xff;
  p[1] = (v >> 8) & 0xff;
  p[2] = (v >> 16) & 0xff;
  p[3] = (v >> 24) & 0xff;
}

uint32_t read32(const uint8_t *p) {
  return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

/** CRC-16/CCITT-FALSE, same as js/band.js. */
uint16_t crc16(const uint8_t *data, uint16_t len) {
  uint16_t crc = 0xffff;
  for (uint16_t i = 0; i < len; i++) {
    crc ^= (uint16_t)data[i] << 8;
    for (uint8_t bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) ? (uint16_t)((crc << 1) ^ 0x1021) : (uint16_t)(crc << 1);
    }
  }
  return crc;
}

uint32_t nowEpoch() {
  if (!timeSynced) return millis() / 1000UL;
  return epochAtSync + (millis() - millisAtSync) / 1000UL;
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------
// File layout: "O", version, count (u16 LE), nextSeq (u16 LE), then packets.
bool queueSave() {
  File file(InternalFS);
  if (!file.open(QUEUE_FILE, FILE_O_WRITE)) return false;

  uint8_t header[6] = { 'O', 1, 0, 0, 0, 0 };
  write16(header + 2, queueCount);
  write16(header + 4, nextSeq);
  file.write(header, sizeof(header));
  if (queueCount) file.write(&queueData[0][0], (uint16_t)queueCount * 12);
  file.close();
  return true;
}

void queueLoad() {
  queueCount = 0;
  nextSeq = 1;

  File file(InternalFS);
  if (!file.open(QUEUE_FILE, FILE_O_READ)) return;

  uint8_t header[6];
  if (file.read(header, sizeof(header)) == sizeof(header) && header[0] == 'O' && header[1] == 1) {
    uint16_t count = read16(header + 2);
    uint16_t seq = read16(header + 4);
    if (seq == 0) seq = 1;
    if (count > MAX_EVENTS) count = MAX_EVENTS;

    uint8_t loaded = 0;
    for (uint16_t i = 0; i < count; i++) {
      uint8_t packet[12];
      if (file.read(packet, sizeof(packet)) != sizeof(packet)) break;
      if (packet[0] != 1) break;
      if (read16(packet + 10) != crc16(packet, 10)) break;
      memcpy(queueData[loaded], packet, sizeof(packet));
      loaded++;
    }
    queueCount = loaded;
    nextSeq = seq;
  }
  file.close();
}

// ---------------------------------------------------------------------------
// Queue operations
// ---------------------------------------------------------------------------
void publishStatus() {
  uint8_t status[8] = { 0 };
  status[0] = 0xff;                         // battery not measured in this MVP
  status[1] = queueCount;
  status[2] = (timeSynced ? 0x01 : 0x00) | (queueFull ? 0x04 : 0x00);
  status[3] = FW_VERSION;
  write16(status + 4, nextSeq - 1);
  write16(status + 6, 0);                   // no schedule on the band
  statusChar.write(status, sizeof(status));
}

void queueRefreshReadValue() {
  if (queueCount) eventChar.write(queueData[0], 12);
}

bool queuePush(uint8_t type, uint8_t comp, uint8_t extraFlags) {
  if (queueCount >= MAX_EVENTS) {
    // Keep the most recent events. A gap remains visible through seq numbers.
    memmove(queueData[0], queueData[1], (MAX_EVENTS - 1) * 12);
    queueCount = MAX_EVENTS - 1;
    queueFull = true;
  }

  uint8_t *packet = queueData[queueCount];
  memset(packet, 0, 12);
  packet[0] = 1;                            // protocol version
  packet[1] = type;
  write16(packet + 2, nextSeq);
  write32(packet + 4, nowEpoch());
  packet[8] = comp;
  packet[9] = (timeSynced ? 0 : FLAG_UNSYNC) | extraFlags;
  write16(packet + 10, crc16(packet, 10));

  nextSeq++;
  if (nextSeq == 0) nextSeq = 1;
  queueCount++;
  queueSave();
  queueRefreshReadValue();
  publishStatus();
  return true;
}

void queueDropUpTo(uint16_t ackSeq) {
  uint8_t drop = 0;
  while (drop < queueCount && read16(queueData[drop] + 2) <= ackSeq) drop++;
  if (!drop) return;

  memmove(queueData[0], queueData[drop], (uint16_t)(queueCount - drop) * 12);
  queueCount -= drop;
  queueSave();
  queueRefreshReadValue();
  publishStatus();
}

// Send the head of the queue. The app acknowledges it, which removes it from
// the queue; if the ack is lost, resend the same packet after 250 ms. Sending
// one packet at a time avoids skipping an event when an Ack arrives mid-loop.
void queueNotifyNext() {
  if (!Bluefruit.connected() || !eventChar.notifyEnabled() || queueCount == 0) return;

  uint16_t seq = read16(queueData[0] + 2);
  if (seq == lastAttemptSeq && (millis() - lastAttemptMs) < 250) return;

  lastAttemptSeq = seq;
  lastAttemptMs = millis();
  eventChar.notify(queueData[0], 12);
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------
void feedbackPress() {
  digitalWrite(MOTOR_PIN, HIGH);
  digitalWrite(LED_PIN, HIGH);
  delay(FEEDBACK_MOTOR_MS);
  digitalWrite(MOTOR_PIN, LOW);
  delay(FEEDBACK_LED_MS - FEEDBACK_MOTOR_MS);
  digitalWrite(LED_PIN, LOW);
}

// ---------------------------------------------------------------------------
// BLE callbacks
// ---------------------------------------------------------------------------
void connectCallback(uint16_t connHandle) {
  (void)connHandle;
  lastAttemptSeq = 0;                        // send the queue head immediately
  lastAttemptMs = 0;
  publishStatus();
}

void disconnectCallback(uint16_t connHandle, uint8_t reason) {
  (void)connHandle;
  (void)reason;
}

void cccdCallback(uint16_t connHandle, BLECharacteristic *chr, uint16_t value) {
  (void)value;
  if (chr->uuid == eventChar.uuid && chr->notifyEnabled(connHandle)) {
    lastAttemptSeq = 0;                      // send the queue head immediately
    lastAttemptMs = 0;
  }
}

void ackCallback(uint16_t connHandle, BLECharacteristic *chr, uint8_t *data, uint16_t len) {
  (void)connHandle;
  (void)chr;
  if (len < 2) return;
  queueDropUpTo(read16(data));
}

void timeCallback(uint16_t connHandle, BLECharacteristic *chr, uint8_t *data, uint16_t len) {
  (void)connHandle;
  (void)chr;
  if (len < 4) return;
  uint32_t epoch = read32(data);
  if (epoch < 1577836800UL) return;          // before 2020-01-01: reject
  epochAtSync = epoch;
  millisAtSync = millis();
  timeSynced = true;
  publishStatus();
}

// ---------------------------------------------------------------------------
// BLE setup
// ---------------------------------------------------------------------------
void setupService() {
  bandService.begin();

  eventChar.setProperties(CHR_PROPS_READ | CHR_PROPS_NOTIFY);
  eventChar.setPermission(SECMODE_OPEN, SECMODE_NO_ACCESS);
  eventChar.setFixedLen(12);
  eventChar.setCccdWriteCallback(cccdCallback);
  eventChar.begin();

  ackChar.setProperties(CHR_PROPS_WRITE);
  ackChar.setPermission(SECMODE_NO_ACCESS, WRITE_PERM);
  ackChar.setFixedLen(2);
  ackChar.setWriteCallback(ackCallback);
  ackChar.begin();

  timeChar.setProperties(CHR_PROPS_WRITE);
  timeChar.setPermission(SECMODE_NO_ACCESS, WRITE_PERM);
  timeChar.setFixedLen(4);
  timeChar.setWriteCallback(timeCallback);
  timeChar.begin();

  statusChar.setProperties(CHR_PROPS_READ);
  statusChar.setPermission(SECMODE_OPEN, SECMODE_NO_ACCESS);
  statusChar.setFixedLen(8);
  statusChar.begin();

  publishStatus();
  queueRefreshReadValue();
}

void startAdvertising() {
  Bluefruit.Advertising.addFlags(BLE_GAP_ADV_FLAGS_LE_ONLY_GENERAL_DISC_MODE);
  Bluefruit.Advertising.addTxPower();
  Bluefruit.Advertising.addService(bandService);

  // The 128-bit service UUID takes most of the 31-byte packet, so put the
  // human-readable name in the scan response.
  Bluefruit.ScanResponse.addName();

  Bluefruit.Advertising.restartOnDisconnect(true);
  Bluefruit.Advertising.setInterval(32, 244);
  Bluefruit.Advertising.setFastTimeout(30);
  Bluefruit.Advertising.start(0);
}

// ---------------------------------------------------------------------------
// Watchdog (10 s). Reset reason is logged as a BOOT event.
// ---------------------------------------------------------------------------
void watchdogBegin() {
  NRF_WDT->CONFIG = (1UL << 1);              // run during sleep, pause on halt
  NRF_WDT->CRV = 10UL * 32768UL;
  NRF_WDT->RREN = 1;
  NRF_WDT->TASKS_START = 1;
}

void watchdogFeed() {
  NRF_WDT->RR[0] = 0x6E524635UL;
}

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------
void buttonISR() {
  buttonIRQ = true;
}

void setup() {
  Serial.begin(115200);

  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(MOTOR_PIN, OUTPUT);
  pinMode(LED_PIN, OUTPUT);
  digitalWrite(MOTOR_PIN, LOW);
  digitalWrite(LED_PIN, LOW);

  // Read and clear reset reason before anything else.
  uint32_t resetReason = NRF_POWER->RESETREAS;
  NRF_POWER->RESETREAS = resetReason;

  InternalFS.begin();
  queueLoad();

  Bluefruit.begin();
  Bluefruit.setName(ADV_NAME);
  Bluefruit.autoConnLed(false);
  Bluefruit.Periph.setConnectCallback(connectCallback);
  Bluefruit.Periph.setDisconnectCallback(disconnectCallback);
  Bluefruit.Security.setMITM(false);          // Just Works + bonding, no keypad on the band

  setupService();
  startAdvertising();

  attachInterrupt(digitalPinToInterrupt(BUTTON_PIN), buttonISR, FALLING);

  // A boot event is a fact, not a dose. comp carries the reset reason bits.
  queuePush(EV_BOOT, (uint8_t)(resetReason & 0xff), 0);

  watchdogBegin();
  Serial.println("OncoTrace band ready");
}

void loop() {
  watchdogFeed();

  if (buttonIRQ) {
    buttonIRQ = false;
    delay(DEBOUNCE_MS);
    if (digitalRead(BUTTON_PIN) == LOW && !buttonHeld) {
      buttonHeld = true;
      queuePush(EV_PRESS, 0xff, 0);
      feedbackPress();
    }
  }
  if (digitalRead(BUTTON_PIN) == HIGH) buttonHeld = false;

  queueNotifyNext();

  delay(5);
}
