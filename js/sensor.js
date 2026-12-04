/*
 * OncoTrace - live heart rate from a wearable (e.g. Fitbit Air in "Share heart rate" mode)
 * via the STANDARD Bluetooth LE Heart Rate Service (0x180D / characteristic 0x2A37),
 * read with Web Bluetooth (Chrome/Edge, https or localhost). No reverse engineering.
 *
 * SAFETY: wrist heart rate is CONTEXT ONLY. It never triggers, cancels or replaces an alert.
 * It is attached to a symptom the patient marks, so the doctor sees it next to the patient's words.
 */
(function (root) {
  'use strict';

  /** Parse a Heart Rate Measurement value (Bluetooth SIG spec, 0x2A37). Accepts DataView. */
  function parseHeartRate(dv) {
    const flags = dv.getUint8(0);
    const is16 = (flags & 0x01) !== 0;
    const contactSupported = (flags & 0x04) !== 0;
    const contactDetected = (flags & 0x02) !== 0;
    const hasEnergy = (flags & 0x08) !== 0;
    const hasRR = (flags & 0x10) !== 0;
    let i = 1;
    const bpm = is16 ? dv.getUint16(i, true) : dv.getUint8(i);
    i += is16 ? 2 : 1;
    if (hasEnergy) i += 2;
    const rr = [];
    if (hasRR) for (; i + 1 < dv.byteLength; i += 2) rr.push(Math.round(dv.getUint16(i, true) / 1024 * 1000)); // ms
    return { bpm, rr, contact: contactSupported ? contactDetected : null };
  }

  /** Rolling buffer of {t, bpm}, keeps the last `windowMs`. */
  function createBuffer(windowMs) {
    const pts = [];
    return {
      push(t, bpm) { pts.push({ t, bpm }); while (pts.length && t - pts[0].t > windowMs) pts.shift(); },
      points() { return pts.slice(); },
      last() { return pts.length ? pts[pts.length - 1] : null; },
      // median of the last `ms` to smooth wrist noise
      median(now, ms) {
        const v = pts.filter(p => now - p.t <= ms).map(p => p.bpm).sort((a, b) => a - b);
        return v.length ? v[Math.floor(v.length / 2)] : null;
      }
    };
  }

  function createSensor(onReading, onStatus) {
    let device = null, timer = null;
    const status = s => onStatus && onStatus(s);

    async function connectBluetooth() {
      if (!navigator.bluetooth) throw new Error('Web Bluetooth indisponible (utilisez Chrome/Edge sur https ou localhost)');
      device = await navigator.bluetooth.requestDevice({ filters: [{ services: ['heart_rate'] }] });
      device.addEventListener('gattserverdisconnected', () => status({ state: 'disconnected', name: device.name }));
      status({ state: 'connecting', name: device.name });
      const server = await device.gatt.connect();
      const service = await server.getPrimaryService('heart_rate');
      const ch = await service.getCharacteristic('heart_rate_measurement');
      ch.addEventListener('characteristicvaluechanged', e => onReading({ t: Date.now(), ...parseHeartRate(e.target.value), source: 'ble', device: device.name || 'capteur BLE' }));
      await ch.startNotifications();
      status({ state: 'live', name: device.name || 'capteur BLE', source: 'ble' });
    }

    // Demo fallback, clearly labelled as simulated in the UI.
    function startSimulation() {
      stop();
      let bpm = 78;
      timer = setInterval(() => {
        bpm = Math.max(58, Math.min(118, bpm + (Math.random() - 0.5) * 4));
        onReading({ t: Date.now(), bpm: Math.round(bpm), rr: [], contact: true, source: 'sim', device: 'Simulation' });
      }, 1000);
      status({ state: 'live', name: 'Simulation', source: 'sim' });
    }

    function stop() {
      if (timer) { clearInterval(timer); timer = null; }
      if (device && device.gatt && device.gatt.connected) device.gatt.disconnect();
      status({ state: 'disconnected' });
    }

    return { connectBluetooth, startSimulation, stop };
  }

  const api = { parseHeartRate, createBuffer, createSensor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.OTSensor = api;
})(typeof self !== 'undefined' ? self : this);
