/*
 * OncoTrace - minimal BLE band link (band firmware <-> web app).
 *
 * The band is a button, a vibration motor and an LED. It creates one PRESS
 * event per press, keeps unacknowledged events in flash and sends them over a
 * custom GATT service. The app stores the event, then writes the highest
 * contiguous sequence number it has stored (Ack). The band deletes only what
 * has been acknowledged.
 *
 * Safety: an event is a fact ("button pressed at 14:03"). It is never a dose,
 * never a diagnosis and never a reason to change the treatment plan.
 *
 * This file is also loaded by Node.js in tests (UMD).
 */
(function (root) {
  'use strict';

  // Custom 128-bit UUIDs. They must match firmware/oncotrace_band/oncotrace_band.ino.
  const SERVICE_UUID = '4f4e434f-5452-4143-4500-000000000001';
  const CHARACTERISTIC_UUIDS = Object.freeze({
    event: '4f4e434f-5452-4143-4500-000000000002',
    ack: '4f4e434f-5452-4143-4500-000000000003',
    time: '4f4e434f-5452-4143-4500-000000000004',
    status: '4f4e434f-5452-4143-4500-000000000005'
  });

  const PROTOCOL_VERSION = 1;
  const PACKET_LEN = 12;

  const EVENTS = Object.freeze({
    PRESS: 0x01,
    OPEN: 0x02,
    CLOSE: 0x03,
    REMINDER_FIRED: 0x04,
    REMINDER_TIMEOUT: 0x05,
    BOOT: 0x10,
    LOW_BATT: 0x11
  });

  const EVENT_LABELS = Object.freeze({
    0x01: 'appui',
    0x02: 'ouverture',
    0x03: 'fermeture',
    0x04: 'rappel',
    0x05: 'rappel expiré',
    0x10: 'démarrage',
    0x11: 'batterie faible'
  });

  const FLAGS = Object.freeze({
    UNSYNC: 0x01,
    REPLAYED: 0x02,
    LOW_BATT: 0x04
  });

  // ---------- bytes / CRC ----------

  function toBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (Array.isArray(value)) return Uint8Array.from(value);
    throw new TypeError('Expected bytes (Uint8Array, DataView or ArrayBuffer)');
  }

  function read16(bytes, offset) {
    return bytes[offset] | (bytes[offset + 1] << 8);
  }

  function read32(bytes, offset) {
    return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
  }

  function write16(bytes, offset, value) {
    bytes[offset] = value & 0xff;
    bytes[offset + 1] = (value >>> 8) & 0xff;
  }

  function write32(bytes, offset, value) {
    bytes[offset] = value & 0xff;
    bytes[offset + 1] = (value >>> 8) & 0xff;
    bytes[offset + 2] = (value >>> 16) & 0xff;
    bytes[offset + 3] = (value >>> 24) & 0xff;
  }

  /** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF), used over packet bytes 0..9. */
  function crc16(value) {
    const bytes = toBytes(value);
    let crc = 0xffff;
    for (let i = 0; i < bytes.length; i++) {
      crc ^= bytes[i] << 8;
      for (let bit = 0; bit < 8; bit++) {
        crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
        crc &= 0xffff;
      }
    }
    return crc;
  }

  // ---------- event packet (12 bytes, spec section 6.2) ----------

  function encodeEvent(event) {
    const e = event || {};
    const out = new Uint8Array(PACKET_LEN);
    out[0] = PROTOCOL_VERSION;
    out[1] = e.type & 0xff;
    write16(out, 2, e.seq & 0xffff);
    write32(out, 4, e.t >>> 0);
    out[8] = e.comp == null ? 0xff : (e.comp & 0xff);
    out[9] = (e.flags || 0) & 0xff;
    write16(out, 10, crc16(out.subarray(0, 10)));
    return out;
  }

  function decodeEvent(value) {
    const bytes = toBytes(value);
    if (bytes.length !== PACKET_LEN || bytes[0] !== PROTOCOL_VERSION) return null;
    if (read16(bytes, 10) !== crc16(bytes.subarray(0, 10))) return null;
    return {
      ver: bytes[0],
      type: bytes[1],
      typeLabel: EVENT_LABELS[bytes[1]] || 'événement ' + bytes[1],
      seq: read16(bytes, 2),
      t: read32(bytes, 4),
      comp: bytes[8],
      flags: bytes[9],
      unsync: !!(bytes[9] & FLAGS.UNSYNC),
      replayed: !!(bytes[9] & FLAGS.REPLAYED),
      lowBatt: !!(bytes[9] & FLAGS.LOW_BATT)
    };
  }

  // ---------- ack / time / status ----------

  function encodeAck(seq) {
    const out = new Uint8Array(2);
    write16(out, 0, seq & 0xffff);
    return out;
  }

  function decodeAck(value) {
    const bytes = toBytes(value);
    return bytes.length >= 2 ? read16(bytes, 0) : null;
  }

  function encodeTime(epochSeconds) {
    const out = new Uint8Array(4);
    write32(out, 0, epochSeconds >>> 0);
    return out;
  }

  function decodeTime(value) {
    const bytes = toBytes(value);
    return bytes.length >= 4 ? read32(bytes, 0) : null;
  }

  /**
   * Status (8 bytes):
   *   0 battery % (0xFF = unknown)
   *   1 queue depth
   *   2 flags: bit0 time synced, bit1 low battery, bit2 queue full
   *   3 firmware version
   *   4..5 last sequence number (LE)
   *   6..7 reserved (schedule version on the pill box)
   */
  function decodeStatus(value) {
    const bytes = toBytes(value);
    if (bytes.length < 8) {
      return { battery: null, queueDepth: 0, synced: false, lowBatt: false, queueFull: false, fw: 0, lastSeq: 0 };
    }
    return {
      battery: bytes[0] === 0xff ? null : bytes[0],
      queueDepth: bytes[1],
      synced: !!(bytes[2] & 0x01),
      lowBatt: !!(bytes[2] & 0x02),
      queueFull: !!(bytes[2] & 0x04),
      fw: bytes[3],
      lastSeq: read16(bytes, 4)
    };
  }

  // ---------- duplicate / gap handling on the app side ----------

  /**
   * Keeps the highest contiguous sequence number stored by the app.
   * A duplicate is not stored again, but its seq can still be acknowledged.
   */
  function createReceiver(options) {
    const opts = options || {};
    let ack = Number(opts.lastAck) || 0;
    const seen = new Set();

    function receive(event) {
      if (!event || typeof event.seq !== 'number') {
        return { stored: false, duplicate: true, ack };
      }
      const duplicate = event.seq <= ack || seen.has(event.seq);
      if (!duplicate) seen.add(event.seq);

      while (seen.has(ack + 1)) ack += 1;
      for (const seq of seen) if (seq <= ack) seen.delete(seq);

      return { stored: !duplicate, duplicate, ack };
    }

    return {
      receive,
      get ack() { return ack; },
      reset(lastAck) {
        ack = Number(lastAck) || 0;
        seen.clear();
      }
    };
  }

  // ---------- real Web Bluetooth link ----------

  function createLink(options) {
    const opts = options || {};
    const onEvent = opts.onEvent || function () {};
    const onStatus = opts.onStatus || function () {};
    const onError = opts.onError || function () {};

    let device = null;
    let ackChar = null;
    let timeChar = null;
    let connected = false;

    async function writeCharacteristic(chr, data) {
      if (!chr) throw new Error('Caractéristique BLE indisponible');
      if (typeof chr.writeValueWithResponse === 'function') return chr.writeValueWithResponse(data);
      return chr.writeValue(data);
    }

    async function connect() {
      if (!root.navigator || !root.navigator.bluetooth) {
        throw new Error('Web Bluetooth indisponible. Utilisez Chrome/Edge sur localhost ou https.');
      }

      onStatus({ state: 'connecting' });
      device = await root.navigator.bluetooth.requestDevice({
        filters: [{ services: [SERVICE_UUID] }],
        optionalServices: [SERVICE_UUID]
      });

      const name = device.name || 'OncoTrace Band';
      const id = device.id || name;
      device.addEventListener('gattserverdisconnected', handleDisconnected);
      onStatus({ state: 'connecting', name, id });

      try {
        const server = await device.gatt.connect();
        const service = await server.getPrimaryService(SERVICE_UUID);
        const eventChar = await service.getCharacteristic(CHARACTERISTIC_UUIDS.event);
        ackChar = await service.getCharacteristic(CHARACTERISTIC_UUIDS.ack);
        timeChar = await service.getCharacteristic(CHARACTERISTIC_UUIDS.time);
        const statusChar = await service.getCharacteristic(CHARACTERISTIC_UUIDS.status);

        let status = decodeStatus(await statusChar.readValue());

        // Time is written on every connection. If bonding is required and the
        // phone has not paired yet, the browser will prompt; a failure must not
        // hide the events already queued on the band.
        try {
          await writeCharacteristic(timeChar, encodeTime(Math.floor(Date.now() / 1000)));
        } catch (e) {
          onError(new Error('Heure non écrite (appairage refusé ?) : ' + e.message));
        }

        // Report the connection and let the app resync its sequence baseline
        // before enabling notifications. Otherwise a queued event can arrive
        // before the resync and be stored a second time when the band retries.
        connected = true;
        onStatus({ state: 'connected', name, id, ...status });

        eventChar.addEventListener('characteristicvaluechanged', handleEventValue);
        await eventChar.startNotifications();
        return status;
      } catch (e) {
        if (device && device.gatt && device.gatt.connected) device.gatt.disconnect();
        onStatus({ state: 'disconnected', name, id });
        throw e;
      }
    }

    function handleEventValue(event) {
      const parsed = decodeEvent(event.target.value);
      if (!parsed) {
        onError(new Error('Paquet BLE invalide (longueur ou CRC).'));
        return;
      }
      onEvent(parsed);
    }

    function handleDisconnected() {
      connected = false;
      onStatus({ state: 'disconnected', name: device && device.name });
    }

    function disconnect() {
      if (device && device.gatt && device.gatt.connected) device.gatt.disconnect();
    }

    async function ack(seq) {
      if (!connected) return;
      await writeCharacteristic(ackChar, encodeAck(seq));
    }

    async function setTime(epochSeconds) {
      if (!timeChar) return;
      await writeCharacteristic(timeChar, encodeTime(epochSeconds || Math.floor(Date.now() / 1000)));
    }

    return {
      connect,
      disconnect,
      ack,
      setTime,
      get connected() { return connected; },
      get deviceId() { return device ? (device.id || device.name) : null; },
      get name() { return device ? (device.name || 'OncoTrace Band') : null; }
    };
  }

  // ---------- simulator with the same packet/ack semantics ----------

  function createSimulator(options) {
    const opts = options || {};
    const onEvent = opts.onEvent || function () {};
    const onStatus = opts.onStatus || function () {};
    const name = 'OncoTrace Band (simulé)';
    const id = 'sim-band';
    let seq = opts.startSeq || 1;
    let connected = false;
    let queue = [];
    const timers = new Set();

    function status() {
      onStatus({
        state: connected ? 'connected' : 'disconnected',
        name,
        id,
        simulated: true,
        battery: 87,
        queueDepth: queue.length,
        synced: true,
        lowBatt: false,
        queueFull: false,
        fw: PROTOCOL_VERSION,
        lastSeq: seq - 1
      });
    }

    function later(fn, ms) {
      const timer = setTimeout(() => {
        timers.delete(timer);
        fn();
      }, ms);
      timers.add(timer);
    }

    function deliver() {
      if (!connected) return;
      while (queue.length && connected) onEvent(queue.shift());
      status();
    }

    function connect() {
      connected = true;
      status();
      later(deliver, 250);
    }

    function press() {
      const event = {
        type: EVENTS.PRESS,
        seq: seq++,
        t: Math.floor(Date.now() / 1000),
        comp: 0xff,
        flags: 0
      };
      queue.push(event);
      if (connected) later(deliver, 300);
      status();
      return event;
    }

    function ack(lastSeq) {
      queue = queue.filter(event => event.seq > lastSeq);
      status();
    }

    function disconnect() {
      connected = false;
      timers.forEach(timer => clearTimeout(timer));
      timers.clear();
      status();
    }

    return {
      connect,
      disconnect,
      press,
      ack,
      get connected() { return connected; },
      get deviceId() { return id; },
      get name() { return name; }
    };
  }

  const api = {
    SERVICE_UUID,
    CHARACTERISTIC_UUIDS,
    PROTOCOL_VERSION,
    PACKET_LEN,
    EVENTS,
    EVENT_LABELS,
    FLAGS,
    crc16,
    encodeEvent,
    decodeEvent,
    encodeAck,
    decodeAck,
    encodeTime,
    decodeTime,
    decodeStatus,
    createReceiver,
    createLink,
    createSimulator
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OTBand = api;
})(typeof self !== 'undefined' ? self : this);
