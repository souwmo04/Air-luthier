import { useEffect, useRef, useState } from 'react';
import { Lab, parseSamples, RESEED, type ConditionResult, type FlowResult } from '../app/lab';
import { store } from '../app/storage';
import { cameraMessage } from '../app/video';
import { GESTURES, GestureNet, leaveOnePersonOut, type Evaluation, type Gesture, type Sample } from '../vision/classifier';

const HOW: Record<Gesture, string> = {
  open: 'Spread your fingers',
  pinch: 'Touch thumb and index finger',
  point: 'Point with your index finger',
  fist: 'Close your hand',
};
const pct = (v: number) => `${(100 * v).toFixed(1)}%`;

export function LabPage() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const lab = useRef<Lab | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<{ what: string; f: number } | null>(null);
  const [message, setMessage] = useState('');
  const [flow, setFlow] = useState<FlowResult | null>(null);
  const [robust, setRobust] = useState<ConditionResult[] | null>(null);
  const [samples, setSamples] = useState<Sample[]>(store.samples);
  const [person, setPerson] = useState('');
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [model, setModel] = useState(() => store.model() !== null);

  useEffect(() => {
    const l = new Lab(canvas.current!);
    lab.current = l;
    return () => l.dispose();
  }, []);

  const job = async (what: string, work: (l: Lab) => Promise<void>) => {
    setMessage('');
    setBusy({ what, f: 0 });
    try {
      await work(lab.current!);
    } catch (e) {
      setMessage(cameraMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const open = (from: 'camera' | File) =>
    job('Loading hand tracking', async (l) => {
      await l.open(from);
      setReady(true);
    });
  const keep = (next: Sample[]) => {
    setSamples(next);
    setEvaluation(null);
    if (!store.saveSamples(next)) setMessage('Browser storage is full, so these samples will be lost when you leave. Export them now.');
  };
  const capture = (gesture: Gesture) =>
    job(HOW[gesture], async (l) => {
      await new Promise((r) => setTimeout(r, 1500));
      const got = await l.capture(person.trim(), gesture, (f) => setBusy({ what: HOW[gesture], f }));
      if (!got.length) throw new Error('No hand was visible. Try again with your hand in view.');
      keep([...samples, ...got]);
    });
  const train = () =>
    job('Training', async () => {
      await new Promise((r) => setTimeout(r, 30)); // let the page show progress first
      const e = leaveOnePersonOut(samples);
      setEvaluation(e);
      store.saveModel(GestureNet.train(samples));
      setModel(true);
      setMessage(
        e
          ? 'Trained. The studio now uses this model to detect pinches.'
          : 'Trained, and the studio now uses it. Add a second person to measure accuracy: testing on the same person would look better than it is.',
      );
    });
  const save = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(samples)], { type: 'application/json' }));
    a.download = 'air-luthier-gestures.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const people = [...new Set(samples.map((s) => s.person))];
  const count = (p: string, g: Gesture) => samples.filter((s) => s.person === p && s.gesture === g).length;
  const trainable = GESTURES.every((g) => samples.some((s) => s.gesture === g));

  return (
    <main className="lab">
      <div className="lab-top">
        <section>
          <h1>Measure the vision behind the instrument</h1>
          <p>Open a camera or a video that shows hands, then run any test below. Everything stays on this device.</p>
          <div className="row">
            <button className={ready ? '' : 'primary'} disabled={!!busy} onClick={() => open('camera')}>Use my camera</button>
            <label className="button">
              Use a video file
              <input type="file" accept="video/*" disabled={!!busy} onChange={(e) => e.target.files?.[0] && open(e.target.files[0])} />
            </label>
          </div>
          {busy && (
            <div className="row" role="status">
              <span>{busy.what}…</span> {busy.f > 0 && <progress value={busy.f} />}
              {busy.f > 0 && <button onClick={() => lab.current?.cancel()}>Stop</button>}
            </div>
          )}
          {message && <p role="status">{message}</p>}
        </section>
        <canvas ref={canvas} width={960} height={540} aria-label="Video with detected hands" />
      </div>

      <section>
        <h2>Follow a fingertip without the neural network</h2>
        <p>
          This project’s own Lucas-Kanade optical flow follows the index fingertip and restarts from MediaPipe every {RESEED} frames.
          The chart shows how far the two drift apart. MediaPipe is the reference here, not the truth: it makes mistakes too.
        </p>
        <button disabled={!ready || !!busy} onClick={() => job('Comparing trackers', async (l) => setFlow(await l.compareFlow((f) => setBusy({ what: 'Comparing trackers', f }))))}>
          Compare trackers (12 s)
        </button>
        {flow && <FlowChart r={flow} />}
      </section>

      <section>
        <h2>Test poor light and distance</h2>
        <p>
          Darkens and shrinks the picture, then counts the frames where a hand is still found. Keep a hand in view throughout.
          A video file gives the fairest comparison, because every condition sees the same clip. Real darkness also adds
          camera noise, so expect real results to be worse.
        </p>
        <button disabled={!ready || !!busy} onClick={() => job('Testing', async (l) => setRobust(await l.robustness((f, name) => setBusy({ what: name, f }))))}>
          Run test (45 s)
        </button>
        {robust && (
          <div className="scroll">
            <table>
              <thead><tr><th>Condition</th><th>Hand found</th><th>Frames</th><th>Median time</th></tr></thead>
              <tbody>
                {robust.map((r) => (
                  <tr key={r.name}><td>{r.name}</td><td>{pct(r.found)}</td><td>{r.frames}</td><td>{r.ms.toFixed(1)} ms</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2>Train your own gesture model</h2>
        <p>
          Record each gesture for four seconds while turning and moving your hand. Repeat with other people: the model is
          always tested on someone it was not trained on.
        </p>
        <label>Who is in front of the camera?
          <input type="text" maxLength={30} value={person} onChange={(e) => setPerson(e.target.value)} placeholder="Person 1" />
        </label>
        <div className="row">
          {GESTURES.map((g) => (
            <button key={g} disabled={!ready || !!busy || !person.trim()} onClick={() => capture(g)} title={HOW[g]}>Record {g}</button>
          ))}
        </div>
        {people.length > 0 && (
          <div className="scroll">
            <table>
              <thead><tr><th>Samples</th>{GESTURES.map((g) => <th key={g}>{g}</th>)}</tr></thead>
              <tbody>
                {people.map((p) => <tr key={p}><td>{p}</td>{GESTURES.map((g) => <td key={g}>{count(p, g)}</td>)}</tr>)}
              </tbody>
            </table>
          </div>
        )}
        <div className="row">
          <button disabled={!trainable || !!busy} onClick={train}>Train and test</button>
          <button disabled={!samples.length} onClick={save}>Export data</button>
          <label className="button">
            Import data
            <input type="file" accept="application/json" onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                keep([...samples, ...parseSamples(await f.text())]);
              } catch {
                setMessage('That file is not an Air Luthier dataset.');
              }
            }} />
          </label>
          <button disabled={!samples.length || !!busy} onClick={() => confirm('Delete every recorded sample?') && keep([])}>Delete samples</button>
          {model && <button onClick={() => { store.saveModel(null); setModel(false); setMessage('The studio is back to the built-in pinch rule.'); }}>Stop using my model</button>}
        </div>
        {!trainable && samples.length > 0 && <small>Record all four gestures to train.</small>}
        {evaluation && (
          <>
            <p><b>{pct(evaluation.accuracy)}</b> correct on people left out of training.</p>
            <div className="scroll">
              <table>
                <thead><tr><th>Actual / predicted</th>{GESTURES.map((g) => <th key={g}>{g}</th>)}</tr></thead>
                <tbody>
                  {GESTURES.map((g, i) => <tr key={g}><td>{g}</td>{evaluation.confusion[i].map((n, j) => <td key={j}>{n}</td>)}</tr>)}
                </tbody>
              </table>
            </div>
            <div className="scroll">
              <table>
                <thead><tr><th>Person left out</th><th>Correct</th><th>Samples</th></tr></thead>
                <tbody>
                  {evaluation.perPerson.map((p) => <tr key={p.person}><td>{p.person}</td><td>{pct(p.accuracy)}</td><td>{p.samples}</td></tr>)}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </main>
  );
}

function FlowChart({ r }: { r: FlowResult }) {
  const values = [...r.flow, ...r.still].filter((v): v is number => v !== null);
  if (!values.length) return <p>No finger could be followed. Try again with a hand clearly in view.</p>;
  const top = Math.max(1, Math.ceil(Math.max(...values)));
  const x = (i: number) => 46 + (i * 470) / (RESEED - 1);
  const y = (v: number) => 220 - (v / top) * 195;
  const path = (a: (number | null)[]) =>
    a.map((v, i) => (v === null ? '' : `${i === 0 || a[i - 1] === null ? 'M' : 'L'}${x(i)} ${y(v)}`)).join('');
  const end = (a: (number | null)[]) => a.findLast((v) => v !== null) ?? 0;
  return (
    <>
      <p>
        Optical flow took <b>{r.flowMs.toFixed(1)} ms</b> per frame and MediaPipe <b>{r.detectorMs.toFixed(1)} ms</b>.
        Flow lost the finger {r.lost} times in {r.frames} frames.
      </p>
      <svg className="chart" viewBox="0 0 640 262" role="img" aria-label="Distance from MediaPipe by frames since restart">
        {[0, top / 2, top].map((v) => (
          <g key={v}>
            <line x1="46" x2="516" y1={y(v)} y2={y(v)} stroke="#49382f" />
            <text x="38" y={y(v) + 4} textAnchor="end">{v}%</text>
          </g>
        ))}
        {[0, 4, 9, 14].map((i) => <text key={i} x={x(i)} y="238" textAnchor="middle">{i + 1}</text>)}
        <text x="281" y="257" textAnchor="middle">Frames since restart (distance is % of picture height)</text>
        <path d={path(r.still)} fill="none" stroke="#a08c7c" strokeWidth="2" strokeDasharray="5 5" />
        <path d={path(r.flow)} fill="none" stroke="#ffb13d" strokeWidth="3" />
        <text x="524" y={y(end(r.still)) + 4}>No tracking</text>
        <text x="524" y={y(end(r.flow)) + (Math.abs(y(end(r.flow)) - y(end(r.still))) < 14 ? 18 : 4)} style={{ fill: '#ffb13d' }}>Optical flow</text>
      </svg>
    </>
  );
}
