// Optional ?gpu=1 probe. Only one sampled frame in flight, and never wait
// for a query. Each consecutive range includes the target switch/resolve.
export function createGpuMeter(renderer, clock = () => performance.now()) {
  const gl = renderer.getContext();
  const ext = gl.createQuery && gl.getExtension('EXT_disjoint_timer_query_webgl2');
  if (!ext) return null;
  const target = ext.TIME_ELAPSED_EXT;
  let pending = [], active = false, next = 0, samples = [], profile;
  function end() {
    if (active) gl.endQuery(target);
    active = false;
  }
  function discard() {
    for (const {q} of pending) gl.deleteQuery(q);
    pending = [];
  }
  function section(name) {
    end();
    const q = gl.createQuery();
    if (!q) return;
    pending.push({name,q});
    gl.beginQuery(target,q);
    active = true;
  }
  const meter = {
    section, end,
    reset() { end(); discard(); samples = []; next = 0; },
    begin(key) {
      if (gl.isContextLost()) { pending = []; samples = []; return; }
      const now = clock();
      if (now < next && key === profile) return;
      if (gl.getParameter(ext.GPU_DISJOINT_EXT) || key !== profile) {
        discard();
        samples = [];
        profile = key;
      }
      if (pending.length) {
        if (!pending.every(({q}) => gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE))) return;
        const times = {};
        for (const {q,name} of pending) times[name] = gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6;
        discard();
        samples.push(times);
        if (samples.length > 8) samples.shift();
      }
      next = now + 125;
      return meter;
    },
    average() {
      const mean = {};
      for (const row of samples) for (const name in row) mean[name] = (mean[name] || 0) + row[name]/samples.length;
      return mean;
    },
    label() {
      if (!samples.length) return '';
      const rows = Object.entries(meter.average());
      const total = rows.reduce((v,[,ms])=>v+ms,0);
      return '\nGPU ' + total.toFixed(1) + ' ms\n' + rows.map(([key,ms])=>key+' '+ms.toFixed(1)).join(' · ');
    }
  };
  return meter;
}
