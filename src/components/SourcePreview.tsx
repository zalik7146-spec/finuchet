import { useEffect, useRef, useState } from 'react';
import { XLSX_MIME } from '../lib/extract';
import { previewFile } from '../lib/fileContent';

function Scan({url}: {url:string}) {
  const box = useRef<HTMLDivElement>(null);
  const [aspect,setAspect] = useState(1);
  const [rotation,setRotation] = useState(0);
  const [zoom,setZoom] = useState(1);
  const [failed,setFailed] = useState(false);
  const sideways = rotation % 180 !== 0;
  const rotate = (by:number) => {
    setRotation(angle => (angle + by + 360) % 360);
    box.current?.scrollTo(0,0);
  };
  if (failed) return <p role="alert">Не удалось показать изображение.</p>;
  return <>
    <div className="mb-2 flex flex-wrap items-center gap-1">
      <button type="button" className="btn px-3 text-lg" aria-label="Повернуть влево" title="Повернуть влево" onClick={()=>rotate(-90)}>↶</button>
      <button type="button" className="btn px-3 text-lg" aria-label="Повернуть вправо" title="Повернуть вправо" onClick={()=>rotate(90)}>↷</button>
      <button type="button" className="btn ml-auto px-3" aria-label="Уменьшить" disabled={zoom === 1} onClick={()=>setZoom(z=>z-.5)}>−</button>
      <button type="button" className="btn px-2 text-sm" aria-label="По ширине" title="По ширине" onClick={()=>setZoom(1)}>{zoom*100}%</button>
      <button type="button" className="btn px-3" aria-label="Увеличить" disabled={zoom >= 5} onClick={()=>setZoom(z=>z+.5)}>+</button>
    </div>
    <div ref={box} className="max-h-[52dvh] overflow-auto rounded border border-line bg-white" tabIndex={0} role="region" aria-label="Просмотр скана">
      <div className="relative overflow-hidden" style={{width:zoom*100+'%',aspectRatio:sideways ? 1/aspect : aspect}}>
        <img className="absolute left-1/2 top-1/2 max-w-none" style={{
          width:(sideways ? aspect : 1)*100+'%',transform:'translate(-50%, -50%) rotate('+rotation+'deg)',
        }} onLoad={e=>setAspect(e.currentTarget.naturalWidth/e.currentTarget.naturalHeight)}
          onError={()=>setFailed(true)} src={url} alt="Загруженный скан" />
      </div>
    </div>
  </>;
}

export function SourcePreview({ file, onHide }: { file: File; onHide?:()=>void }) {
  const [source, setSource] = useState<{url:string;type:string}>();
  const [error,setError] = useState('');
  const [mobileOpen, setMobileOpen] = useState(!!onHide);
  useEffect(() => {
    let alive = true;
    let url = '';
    setSource(undefined);
    setError('');
    void previewFile(file,file.name).then(checked=>{
      if (!alive) return;
      url = URL.createObjectURL(checked);
      setSource({url,type:checked.type});
    }).catch(()=>{if (alive) setError('Просмотр файла недоступен.');});
    return () => { alive=false; if (url) URL.revokeObjectURL(url); };
  }, [file]);
  const sheet = source?.type === XLSX_MIME;
  return (
    <aside className="min-w-0 self-start border-b border-line bg-canvas p-3 sm:p-4 lg:sticky lg:top-0 lg:border-r lg:border-b-0" aria-label="Оригинал документа">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-bold">Оригинал документа</h3>
        {onHide && <button type="button" className="link" onClick={onHide}>Скрыть оригинал</button>}
      </div>
      <p className="mt-1 break-all text-sm text-slate-600" title={file.name}>{file.name}</p>
      {error && <p role="alert">{error}</p>}
      {source && <div className="mt-2 flex flex-wrap justify-between gap-2">
        {sheet ? <a className="link" href={source.url} download={file.name}>Скачать Excel</a>
          : <a className="link" href={source.url} target="_blank" rel="noopener noreferrer">Открыть отдельно</a>}
        {!onHide && !sheet && <button type="button" className="link lg:hidden" aria-expanded={mobileOpen} onClick={() => setMobileOpen(!mobileOpen)}>
          {mobileOpen ? 'Скрыть оригинал' : 'Показать оригинал'}
        </button>}
      </div>}
      {!sheet && source && <div className={'mt-3 lg:block ' + (mobileOpen ? 'block' : 'hidden')}>
        {source.type === 'application/pdf'
          ? <iframe className="h-[55dvh] w-full rounded border border-line bg-white" title="Исходный PDF" src={source.url} />
          : <Scan url={source.url} />}
      </div>}
    </aside>
  );
}
