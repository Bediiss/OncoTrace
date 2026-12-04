# OncoTrace — button band firmware (MVP)

Minimal, functional firmware for the **Seeed XIAO nRF52840** button band. It is
the hardware counterpart of `js/band.js`; the browser app can connect to it
with Web Bluetooth and receives one `PRESS` event per button press.

> Prototype only. Fictional data during the hackathon. A button press is a
> timestamped fact, not a dose, not a diagnosis and not a reason to change the
> treatment plan.

## What is implemented

| Spec | MVP status |
|---|---|
| E-01 one `PRESS` event per press | yes |
| E-02 debounce 30–50 ms | yes (`DEBOUNCE_MS = 40`, tune on the real button) |
| E-03 haptic + LED feedback | yes (motor + LED) |
| E-07 queue survives a power cycle | yes (internal flash `/onco.q`, max 32 events) |
| E-08 ordered delivery without duplicates | firmware sends in order; app acks highest contiguous seq; app deduplicates |
| E-09 time set by the phone, `UNSYNC` flag | yes; if time was never set, events carry the `UNSYNC` flag |
| E-10 only a bonded phone writes time/ack | yes by default (`REQUIRE_BONDING 1`); see below |
| E-11 no patient identity | yes; only a queue and a firmware version |
| E-13 watchdog + reset reason | 10 s watchdog; `BOOT` event carries the reset-reason bits |

Not implemented in this MVP: battery measurement / `LOW_BATT` (status reports
`0xFF` = unknown), deep `System OFF` sleep, pill box, schedule transfer. The
device is a band MVP only.

## Wiring

| Signal | XIAO pin | Notes |
|---|---|---|
| Button | `D1` | other side to GND; internal pull-up; `FALLING` interrupt |
| Motor drive | `D2` | 1 kΩ to NPN base (2N2222/BC337), motor between 3V3 and collector, flyback diode across motor, emitter to GND |
| LED | `D3` | 330 Ω series resistor to LED, other side to GND |
| Battery | `BAT+` / `BAT-` | 3.7 V LiPo, 100–150 mAh; charge through USB-C |

Never drive the vibration motor directly from a GPIO. Use the transistor and
the flyback diode.

## Flash

1. Install the **Seeed nRF52 Boards** core (Adafruit Bluefruit / nRF52 core) in
   Arduino IDE.
2. Select the XIAO nRF52840 board and the correct USB port.
3. Open `oncotrace_band/oncotrace_band.ino` and upload.
4. On first boot the board advertises as **OncoTrace Band**. In the app click
   **Connecter le bracelet**, choose the device and accept pairing if prompted.
5. Press the button: the motor/LED pulse, and the app creates a journal entry
   marked “à détailler”.

If pairing is a problem during the hackathon demo, set
`#define REQUIRE_BONDING 0` at the top of the sketch, re-flash, and reconnect.
The default is `1` because time and acknowledgements are writes that must not
be open to an unbonded client.

## BLE interface

Custom 128-bit service and characteristics (must match `js/band.js`):

| Role | UUID | Access |
|---|---|---|
| Service | `4f4e434f-5452-4143-4500-000000000001` | |
| Event | `...0002` | read, notify, 12 bytes |
| Ack | `...0003` | write, 2 bytes (highest contiguous seq, LE) |
| Time | `...0004` | write, 4 bytes (Unix seconds, LE) |
| Status | `...0005` | read, 8 bytes |

Status bytes: `[battery %, queue depth, flags, fw version, last seq LE (2), reserved (2)]`.
Flags: bit 0 time synced, bit 1 low battery, bit 2 queue full.

### Event packet (12 bytes)

| Byte | Meaning |
|---|---|
| 0 | protocol version = 1 |
| 1 | type: `0x01` PRESS, `0x10` BOOT |
| 2–3 | sequence number (LE) |
| 4–7 | Unix seconds if synced, seconds since boot otherwise (LE) |
| 8 | compartment (`0xFF` for the band) or reset reason on BOOT |
| 9 | flags: bit 0 UNSYNC, bit 1 replayed, bit 2 low battery |
| 10–11 | CRC-16/CCITT-FALSE over bytes 0–9 (LE) |

## Delivery protocol

1. App connects, enables notifications, reads status and writes the current
   time.
2. Firmware sends the oldest unacknowledged event. Once the app acknowledges
   it, the next event is sent; if no Ack arrives, the same event is resent
   after 250 ms (stop-and-wait).
3. App stores each new event and writes an Ack with the highest contiguous
   sequence number it has stored.
4. Firmware deletes events up to that sequence number. Unacknowledged events
   remain in flash and are sent again at the next connection.
5. The app deduplicates by sequence number and keeps one Ack per band, so a
   simulator session cannot make a real band skip its queued events.

## Testing without hardware

The app has **Simuler un appui**. It uses the same 12-byte packet, queue and
Ack logic in `js/band.js`, so the journal, doctor summary and reliability tests
work without a board. This is clearly labelled “simulé” in the UI.

Automated protocol tests: `node --test tests/all.test.js` from the repository
root.
