import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { store } from '../app/storage';
import { START_CHOICES, Studio } from '../app/studio';
import { cameraMessage } from '../app/video';
import { INSTRUMENTS, NOTE_NAMES, SCALES, type InstrumentId, type ScaleId } from '../engine/music';
import { SONGS } from '../session/lesson';
import { decode, encode, type Performance } from '../session/performance';

const none = () => () => {};
const GRADES = { perfect: 'Perfect', good: 'Good', off: 'Off the beat', missed: 'Missed' };

export function StudioPage({ shared }: { shared: string | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [studio, setStudio] = useState<Studio | null>(null);
  useEffect(() => {
    const s = new Studio(canvas.current!);
    setStudio(s);
    return () => s.dispose();
  }, []);
  return (
    <main className="studio">
      <div className="stage">
        <canvas ref={canvas} aria-label="Stage where your strings appear" />
        {studio && <Overlay studio={studio} shared={shared} />}
      </div>
      {studio && <Panel studio={studio} />}
    </main>
  );
}

function useStudio(studio: Studio | null) {
  return useSyncExternalStore(studio?.subscribe ?? none, () => studio?.state ?? null)!;
}

function Overlay({ studio, shared }: { studio: Studio; shared: string | null }) {
  const s = useStudio(studio);
  const [error, setError] = useState('');
  const [gift, setGift] = useState<Performance | null>(null);
  useEffect(() => {
    setGift(null);
    setError('');
    if (!shared) return;
    let live = true;
    decode(shared).then(
      (p) => live && setGift(p),
      () => live && setError('This performance link is damaged or incomplete. Ask for it again.'),
    );
    return () => {
      live = false;
    };
  }, [shared]);

  const start = (mode: 'camera' | 'mouse' | File) => {
    setError('');
    studio.start(mode).catch((e) => setError(cameraMessage(e)));
  };

  if (s.playing) {
    return (
      <div className="badge">
        Playing {s.playing} <button onClick={() => studio.stopReplay()}>Stop</button>
      </div>
    );
  }
  if (s.calibrating) {
    return (
      <div className="calibrate" role="status">
        <strong>{s.calibrating.text}</strong>
        {s.calibrating.progress !== null && <progress value={s.calibrating.progress} />}
        <button onClick={() => studio.cancelCalibration()}>Cancel</button>
      </div>
    );
  }
  if (s.lesson) {
    return (
      <div className="badge" aria-live="polite">
        {s.lesson.last ? GRADES[s.lesson.last] : s.lesson.name}{' '}
        <button onClick={() => studio.stopLesson()}>Stop</button>
      </div>
    );
  }
  if (s.mode !== 'idle') return s.recording ? <div className="badge rec">Recording</div> : null;
  return (
    <div className="welcome">
      {s.loading ? (
        <p role="status">{s.loading}</p>
      ) : (
        <>
          <h1>Build an instrument out of thin air</h1>
          <p>
            Pinch your thumb against any finger, drag, and let go to draw a string. Or pinch with both hands and pull
            apart. Flick a finger through it to play. Longer strings sound lower.
          </p>
          {gift && (
            <button className="primary" onClick={() => studio.play(gift)}>Play “{gift.name}”</button>
          )}
          <div className="row">
            <button className={gift ? '' : 'primary'} onClick={() => start('camera')}>Use my camera</button>
            <button onClick={() => start('mouse')}>Play with the mouse</button>
            <label className="button">
              Use a video file
              <input type="file" accept="video/*" onChange={(e) => e.target.files?.[0] && start(e.target.files[0])} />
            </label>
          </div>
          <p className="quiet">Your video is processed on this device and never uploaded.</p>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

function Panel({ studio }: { studio: Studio }) {
  const s = useStudio(studio);
  const [volume, setVolume] = useState(1);
  const [withVideo, setWithVideo] = useState(false);
  const [saved, setSaved] = useState(store.performances);
  const [note, setNote] = useState('');
  const [link, setLink] = useState('');
  const [song, setSong] = useState(SONGS[0].id);
  const [bpm, setBpm] = useState(60);
  const active = s.mode !== 'idle';
  const busy = !!s.lesson || !!s.playing || !!s.calibrating;

  const update = (list: Performance[], message: string) => {
    if (store.savePerformances(list)) {
      setSaved(list);
      setNote(message);
      return true;
    }
    setNote('This browser’s storage is full. Delete an old performance and try again.');
    return false;
  };
  const share = async (p: Performance) => {
    const url = `${location.href.split('#')[0]}#/play/${await encode(p)}`;
    try {
      await navigator.clipboard.writeText(url);
      setLink('');
      setNote('Link copied. Anyone who opens it can play this performance.');
    } catch {
      setLink(url);
      setNote('Copy this link:');
    }
  };

  return (
    <aside className="panel">
      {active && (
        <section className="session">
          <div className="stats" aria-label="Tracking statistics">
            {s.stats ? (
              <>
                <span><b>{s.stats.hands}</b> of 2 hands seen</span>
                <span><b>{s.stats.fps.toFixed(0)}</b> fps</span>
                <span><b>{s.stats.inferenceMs.toFixed(0)}</b> ms tracking</span>
                <span title="Estimated from the frame reaching the browser to sound leaving it. Camera exposure and Bluetooth are not included.">
                  <b>{s.stats.delayMs.toFixed(0)}</b> ms to sound
                </span>
              </>
            ) : (
              <span>{s.mode === 'mouse' ? 'Drag to add a string. Sweep across to play.' : 'Measuring…'}</span>
            )}
          </div>
          {s.stats?.dark && <p>Your video is very dark. Light on your hands will help the most.</p>}
          <button onClick={() => studio.stop()}>Leave stage</button>
        </section>
      )}

      <section>
        <h2>Instrument</h2>
        <div className="choices" role="group" aria-label="Sound">
          {Object.entries(INSTRUMENTS).map(([id, i]) => (
            <button key={id} aria-pressed={s.tuning.instrument === id} onClick={() => studio.setTuning({ instrument: id as InstrumentId })}>
              {i.name}
            </button>
          ))}
        </div>
        <div className="pair">
          <label>Key
            <select value={s.tuning.root} onChange={(e) => studio.setTuning({ root: Number(e.target.value) })}>
              {NOTE_NAMES.map((n, i) => <option key={n} value={i}>{n}</option>)}
            </select>
          </label>
          <label>Scale
            <select value={s.tuning.scale} onChange={(e) => studio.setTuning({ scale: e.target.value as ScaleId })}>
              {Object.entries(SCALES).map(([id, v]) => <option key={id} value={id}>{v.name}</option>)}
            </select>
          </label>
        </div>
        <label>Volume
          <input type="range" min={0} max={1.5} step={0.05} value={volume}
            onChange={(e) => { setVolume(Number(e.target.value)); studio.setVolume(Number(e.target.value)); }} />
        </label>
      </section>

      <section>
        <h2>Strings <span className="count">{s.strings}</span></h2>
        <div className="row">
          <button disabled={!s.canUndo || busy} onClick={() => studio.undo()}>Undo</button>
          <button disabled={!s.strings || busy} onClick={() => studio.clear()}>Remove all</button>
        </div>
        <label>Start with
          <select value={s.startWith} disabled={busy} onChange={(e) => studio.startWith(Number(e.target.value))}>
            {START_CHOICES.map((n) => <option key={n} value={n}>{n === 0 ? 'No strings' : n === 1 ? '1 string' : `${n} strings`}</option>)}
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={s.oneHand} onChange={(e) => studio.setOption({ oneHand: e.target.checked })} /> Draw strings with one hand</label>
        <small>{s.oneHand ? 'Pinch in an empty spot, drag, then let go. Both hands work too.' : 'Pinch with both hands and pull apart.'}</small>
        <div className="row">
          <button disabled={(s.mode !== 'camera' && s.mode !== 'file') || busy || s.recording || !!s.calibrating} onClick={() => studio.startCalibration()}>
            {s.calibrated ? 'Calibrate again' : 'Calibrate to my hand'}
          </button>
          {s.calibrated && <button onClick={() => studio.resetCalibration()}>Reset</button>}
        </div>
        {s.calibrationNote ? <p role="status">{s.calibrationNote}</p> : <small>Takes 10 seconds with the camera on. Do it again if your light or seat changes.</small>}
        <label className="check"><input type="checkbox" checked={s.autoLight} onChange={(e) => studio.setOption({ autoLight: e.target.checked })} /> Brighten dim video automatically</label>
        <label>Pinch detection
          <select value={s.sensitivity} onChange={(e) => studio.setOption({ sensitivity: Number(e.target.value) })}>
            <option value={0.8}>Strict: fingers must touch</option>
            <option value={1}>Normal</option>
            <option value={1.3}>Easy: fingers nearly touch</option>
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={s.locked} onChange={(e) => studio.setOption({ locked: e.target.checked })} /> Lock strings while playing</label>
        <label className="check"><input type="checkbox" checked={s.showLabels} onChange={(e) => studio.setOption({ showLabels: e.target.checked })} /> Show note names</label>
        <label className="check"><input type="checkbox" checked={s.allFingers} onChange={(e) => studio.setOption({ allFingers: e.target.checked })} /> Play with all five fingers</label>
        <label>Motion prediction: {s.lookaheadMs} ms
          <input type="range" min={0} max={60} step={5} value={s.lookaheadMs} onChange={(e) => studio.setOption({ lookaheadMs: Number(e.target.value) })} />
          <small>Plays slightly early to hide camera delay. Too much causes false notes.</small>
        </label>
      </section>

      <section>
        <h2>Record</h2>
        <div className="row">
          {s.recording ? (
            <button className="primary" onClick={() => studio.stopRecording()}>Stop recording</button>
          ) : (
            <button disabled={!active || busy} onClick={() => { setNote(''); setLink(''); studio.startRecording(withVideo); }}>Record</button>
          )}
          <label className="check"><input type="checkbox" checked={withVideo} disabled={s.recording} onChange={(e) => setWithVideo(e.target.checked)} /> Also make a video</label>
        </div>
        {!active && <small>Start playing to record.</small>}
        {s.finished && (
          <div className="row">
            <button disabled={saved.includes(s.finished)} onClick={() => update([s.finished!, ...saved], 'Saved in this browser.')}>
              {saved.includes(s.finished) ? 'Saved' : 'Save performance'}
            </button>
            <button onClick={() => studio.play(s.finished!)}>Replay</button>
            <button onClick={() => share(s.finished!)}>Copy link</button>
          </div>
        )}
        {s.video && <a className="button" href={s.video.url} download={`air-luthier.${s.video.type}`}>Download video</a>}
        {note && <p role="status">{note}</p>}
        {link && <input readOnly aria-label="Performance link" value={link} onFocus={(e) => e.target.select()} />}
        {saved.length > 0 && (
          <ul className="saved">
            {saved.map((p, i) => (
              <li key={i}>
                <span>{p.name}<small>{Math.round(p.duration / 1000)} s</small></span>
                <button onClick={() => studio.play(p)} aria-label={`Play ${p.name}`}>Play</button>
                <button onClick={() => share(p)} aria-label={`Copy link to ${p.name}`}>Link</button>
                <button onClick={() => confirm(`Delete “${p.name}”?`) && update(saved.filter((x) => x !== p), 'Deleted.')} aria-label={`Delete ${p.name}`}>Delete</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2>Learn a song</h2>
        <div className="pair">
          <label>Song
            <select value={song} onChange={(e) => setSong(e.target.value)}>
              {SONGS.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <label>Speed
            <select value={bpm} onChange={(e) => setBpm(Number(e.target.value))}>
              <option value={45}>Slow</option><option value={60}>Medium</option><option value={90}>Fast</option>
            </select>
          </label>
        </div>
        <button disabled={!active || busy} onClick={() => studio.startLesson(SONGS.find((x) => x.id === song)!, bpm)}>Start lesson</button>
        <small>{active ? 'Flick each string as its dot reaches the dashed line. Move slowly to pass a string silently.' : 'Start playing to take a lesson.'}</small>
        {s.result && (
          <div className="result" role="status">
            <b>{s.result.score}</b>
            <span>
              {s.result.perfect} perfect, {s.result.good} good, {s.result.off} off the beat, {s.result.missed} missed, {s.result.extra} extra.
              {Math.abs(s.result.averageError) >= 15 && ` You play about ${Math.abs(Math.round(s.result.averageError))} ms ${s.result.averageError > 0 ? 'late' : 'early'}.`}
            </span>
          </div>
        )}
      </section>
    </aside>
  );
}
