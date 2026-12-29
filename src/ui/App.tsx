import { lazy, Suspense, useEffect, useState } from 'react';
import { StudioPage } from './StudioPage';

const LabPage = lazy(() => import('./LabPage').then((m) => ({ default: m.LabPage })));

export function App() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  const lab = hash.startsWith('#/lab');
  const shared = hash.startsWith('#/play/') ? hash.slice(7) : null;
  return (
    <>
      <header className="top">
        <a className="brand" href="#/">Air Luthier</a>
        <nav aria-label="Main">
          <a href="#/" aria-current={lab ? undefined : 'page'}>Studio</a>
          <a href="#/lab" aria-current={lab ? 'page' : undefined}>Vision lab</a>
        </nav>
      </header>
      {lab ? (
        <Suspense fallback={<p className="wait">Loading…</p>}><LabPage /></Suspense>
      ) : (
        <StudioPage shared={shared} />
      )}
    </>
  );
}
