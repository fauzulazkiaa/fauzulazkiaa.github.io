// Pratinjau kamera langsung (WebRTC). Sinyal lewat ruangan yang sama.
const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
const clean = o => JSON.parse(JSON.stringify(o));

// Dijalankan di HP berperan Kamera.
export function startCameraShare(room) {
  if (!window.RTCPeerConnection) return () => {};
  const peers = {};
  const pending = new Set();
  const ch = 'rtc-' + room.id;
  room.sync.clear(ch);
  const close = sid => { const pc = peers[sid]; if (pc) { try { pc.close(); } catch {} delete peers[sid]; } };
  const tune = sender => {
    try {
      const p = sender.getParameters();
      p.encodings = p.encodings && p.encodings.length ? p.encodings : [{}];
      p.encodings[0].maxBitrate = 1500000;
      p.encodings[0].scaleResolutionDownBy = 2;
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

// Dijalankan di Studio: meminta pratinjau dari satu kamera.
export function createViewer(room) {
  const pcs = {};
  const handlers = {};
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
  return {
    watch(camId, onStream, onState) {
      this.stop(camId);
      const pc = new RTCPeerConnection({ iceServers: ICE });
      pcs[camId] = pc;
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.ontrack = e => onStream(e.streams[0] || new MediaStream([e.track]));
      pc.onicecandidate = e => { if (e.candidate) room.sync.send('rtc-' + camId, { type: 'ice', from: room.id, cand: clean(e.candidate.toJSON()) }); };
      pc.onconnectionstatechange = () => onState && onState(pc.connectionState);
      handlers[camId] = onStream;
      room.sync.send('rtc-' + camId, { type: 'want', from: room.id });
    },
    stop(camId) {
      const pc = pcs[camId];
      if (pc) { try { pc.close(); } catch {} delete pcs[camId]; room.sync.send('rtc-' + camId, { type: 'bye', from: room.id }); }
    },
    stopAll() { Object.keys(pcs).forEach(id => this.stop(id)); }
  };
}
