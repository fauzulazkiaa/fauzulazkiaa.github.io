// Tampilan teks bergulir yang dipakai Prompter, Remote, Studio, dan Kamera.
import * as C from './core.js';

export function mountText(box, room, { scale = 1, applyMirror = true, readline = true } = {}) {
  box.classList.add('tv');
  box.innerHTML = `<div class="tv-stage"><div class="tv-text"></div></div>${readline ? '<div class="tv-line"><i></i><i></i></div>' : ''}`;
  const stage = box.querySelector('.tv-stage'), txt = box.querySelector('.tv-text'), rl = box.querySelector('.tv-line');
  let max = 1;
  const layout = () => {
    const v = room.vw, o = room.opts;
    const H = stage.clientHeight || 1;
    const font = Math.max(10, v.font * scale);
    const lineY = Math.round(v.line * H);
    const [fg, bg] = C.THEMES[o.theme] || C.THEMES.wb;
    box.style.setProperty('--tv-fg', fg); box.style.setProperty('--tv-bg', bg);
    txt.style.fontFamily = (C.FAMILIES[o.family] || C.FAMILIES.sans)[0];
    txt.style.fontSize = font + 'px';
    txt.style.lineHeight = o.lh;
    txt.style.paddingLeft = txt.style.paddingRight = `max(${o.margin}%, env(safe-area-inset-left))`;
    txt.style.paddingTop = Math.max(0, lineY - font * o.lh * 0.5) + 'px';
    txt.style.paddingBottom = (H - lineY) + 'px';
    const sx = applyMirror && v.mirror ? -1 : 1, sy = applyMirror && o.flipV ? -1 : 1;
    stage.style.transform = `scale(${sx},${sy})`;
    box.classList.toggle('dim', !!o.dim);
    box.style.setProperty('--line-y', (o.flipV && applyMirror ? H - lineY : lineY) + 'px');
    if (rl) rl.style.top = (o.flipV && applyMirror ? H - lineY : lineY) + 'px';
    max = Math.max(1, txt.offsetHeight - H);
  };
  const render = () => { txt.innerHTML = room.parsed.html; layout(); };
  render();
  const unsubs = [room.sub('script', render), room.sub('view', layout), room.sub('opts', layout)];
  const ro = new ResizeObserver(layout); ro.observe(stage);
  return {
    stage, txt,
    get max() { return max; },
    tick(p) { txt.style.transform = `translate3d(0,${(-p * max).toFixed(1)}px,0)`; },
    layout,
    destroy() { unsubs.forEach(u => u()); ro.disconnect(); }
  };
}
