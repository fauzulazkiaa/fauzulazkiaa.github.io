// Pratinjau kamera langsung (WebRTC) dan kiriman take ke Studio lewat data channel.
// Sinyal lewat ruangan yang sama (Firebase).
const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
const clean = o => JSON.parse(JSON.stringify(o));
const CHUNK = 64 * 1024;

// Dijalankan di HP berperan Kamera.
export function startCameraShare(room) {
  if (!window.RTCPeerConnection) return () => {};
  const peers = {};
  const pending = new Set();
  room.takeChannels = {};
  const ch = 'rtc-' + room.id;
  room.sync.clear(ch);
  const close = sid => {
    const pc = peers[sid];
    if (pc) { try { pc.close(); } catch {} delete peers[sid]; }
    if (room.takeChannels[sid]) { delete room.takeChannels[sid]; room.emit('takechan'); }
  };
  const tune = sender => {
    try {
      const p = sender.getParameters();
      p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}];
      p.encodings[0].maxBitrate = 2500000;
      p.encodings[0].scaleResolutionDownBy = 1.5;
      sender.setParameters(p).catch(() => {});
    } catch {}
  };
  async function connect(sid) {
    close(sid);
    const stream = room.camStream;
    if (!stream) { pending.add(sid); return; }
    pending.delete(sid);
    const pc = new RTCPeerConnection({ iceServers: ICE });
    peers[sid] = pc;
    const vt = stream.getVideoTracks()[0];
    if (vt) tune(pc.addTrack(vt, stream));
    const dc = pc.createDataChannel('takes', { ordered: true });
    dc.binaryType = 'arraybuffer';
    dc.onopen = () => { room.takeChannels[sid] = dc; room.emit('takechan'); };
    dc.onclose = () => { if (room.takeChannels[sid] === dc) { delete room.takeChannels[sid]; room.emit('takechan'); } };
    pc.onicecandidate = e => { if (e.candidate) room.sync.send('rtc-' + sid, { type: 'ice', from: room.id, cand: clean(e.candidate.toJSON()) }); };
    pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) close(sid); };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    room.sync.send('rtc-' + sid, { type: 'offer', from: room.id, sdp: offer.sdp });
  }
  room.sync.listen(ch, m => {
    if (!m || !m.from) return;
    if (m.type === 'want') connect(m.from).catch(() => {});
    else if (m.type === 'answer' && peers[m.from]) peers[m.from].setRemoteDescription({ type: 'answer', sdp: m.sdp }).catch(() => {});
    else if (m.type === 'ice' && peers[m.from]) peers[m.from].addIceCandidate(m.cand).catch(() => {});
    else if (m.type === 'bye') close(m.from);
  });
  const unsub = room.sub('camstream', () => {
    const stream = room.camStream;
    if (!stream) return;
    [...pending].forEach(sid => connect(sid).catch(() => {}));
    const vt = stream.getVideoTracks()[0];
    Object.values(peers).forEach(pc => pc.getSenders().forEach(s => { if (s.track && s.track.kind === 'video' && vt) s.replaceTrack(vt).catch(() => {}); }));
  });
  return () => { unsub(); Object.keys(peers).forEach(close); };
}

// Kirim satu take lewat data channel. Selesai saat Studio membalas "ok".
export async function sendTake(dc, t, meta, onProg) {
  const size = t.blob.size;
  dc.bufferedAmountLowThreshold = 1 << 20;
  const ack = new Promise((res, rej) => {
    const to = setTimeout(() => { dc.removeEventListener('message', h); rej(new Error('timeout')); }, 120000);
    const h = e => { if (typeof e.data !== 'string') return; try { const m = JSON.parse(e.data); if (m.type === 'ok' && m.id === t.id) { clearTimeout(to); dc.removeEventListener('message', h); res(); } } catch {} };
    dc.addEventListener('message', h);
  });
  dc.send(JSON.stringify({ type: 'take', id: t.id, size, ...meta }));
  let off = 0;
  while (off < size) {
    if (dc.readyState !== 'open') throw new Error('closed');
    if (dc.bufferedAmount > (8 << 20)) await new Promise(r => dc.addEventListener('bufferedamountlow', r, { once: true }));
    const ab = await t.blob.slice(off, off + CHUNK).arrayBuffer();
    dc.send(ab);
    off += ab.byteLength;
    onProg && onProg(off / size);
  }
  dc.send(JSON.stringify({ type: 'end', id: t.id }));
  await ack;
}

// Dijalankan di Studio: pratinjau dari kamera dan penerima take.
export function createViewer(room, { onTake, onProgress } = {}) {
  const pcs = {};
  const ch = 'rtc-' + room.id;
  room.sync.clear(ch);
  room.sync.listen(ch, async m => {
    if (!m || !m.from) return;
    const pc = pcs[m.from];
    if (m.type === 'offer' && pc) {
      await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
      const ans = await pc.createAnswer();
      await pc.setLocalDescription(ans);
      room.sync.send('rtc-' + m.from, { type: 'answer', from: room.id, sdp: ans.sdp });
    } else if (m.type === 'ice' && pc) pc.addIceCandidate(m.cand).catch(() => {});
  });
  const receive = (camId, dc) => {
    dc.binaryType = 'arraybuffer';
    let cur = null;
    dc.onmessage = async e => {
      if (typeof e.data === 'string') {
        let m; try { m = JSON.parse(e.data); } catch { return; }
        if (m.type === 'take') { cur = { meta: m, parts: [], got: 0 }; onProgress && onProgress(camId, m, 0); }
        else if (m.type === 'end' && cur && cur.meta.id === m.id) {
          const meta = cur.meta, blob = new Blob(cur.parts, { type: meta.mime || 'video/mp4' });
          cur = null;
          try { if (onTake) await onTake(camId, meta, blob); dc.send(JSON.stringify({ type: 'ok', id: meta.id })); } catch {}
          onProgress && onProgress(camId, meta, null);
        }
        return;
      }
      if (!cur) return;
      cur.parts.push(e.data); cur.got += e.data.byteLength;
      onProgress && onProgress(camId, cur.meta, cur.got / (cur.meta.size || 1));
    };
  };
  return {
    watch(camId, onStream, onState) {
      this.stop(camId);
      const pc = new RTCPeerConnection({ iceServers: ICE });
      pcs[camId] = pc;
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.ontrack = e => onStream(e.streams[0] || new MediaStream([e.track]));
      pc.ondatachannel = e => { if (e.channel.label === 'takes') receive(camId, e.channel); };
      pc.onicecandidate = e => { if (e.candidate) room.sync.send('rtc-' + camId, { type: 'ice', from: room.id, cand: clean(e.candidate.toJSON()) }); };
      pc.onconnectionstatechange = () => onState && onState(pc.connectionState);
      room.sync.send('rtc-' + camId, { type: 'want', from: room.id });
    },
    stop(camId) {
      const pc = pcs[camId];
      if (pc) { try { pc.close(); } catch {} delete pcs[camId]; room.sync.send('rtc-' + camId, { type: 'bye', from: room.id }); }
    },
    stopAll() { Object.keys(pcs).forEach(id => this.stop(id)); }
  };
}
