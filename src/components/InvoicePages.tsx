import { useEffect, useRef, useState } from 'react';
import { joinInvoicePages, pageSelection, type InvoicePage } from '../lib/invoicePages';
import { Modal } from './ui';

function PageImage({file,turns}:InvoicePage) {
  const [url,setUrl] = useState('');
  useEffect(()=>{
    const src = URL.createObjectURL(file);
    setUrl(src);
    return ()=>URL.revokeObjectURL(src);
  },[file]);
  return url ? <img className="size-20 shrink-0 rounded border border-line bg-white object-contain sm:size-28"
    style={{imageOrientation:'none', transform:'rotate('+(turns*90)+'deg)'}} src={url} alt="" /> : null;
}

export function InvoicePages({ files, onClose, onReady }: {
  files:File[];
  onClose:()=>void;
  onReady:(file:File, pageCount:number)=>void;
}) {
  const nextId = useRef(files.length);
  const input = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  const [pages,setPages] = useState(()=>files.map((file,id)=>({file,id,turns:0})));
  const [message,setMessage] = useState('');
  const [working,setWorking] = useState(false);
  useEffect(()=>{
    alive.current = true;
    return ()=>{alive.current = false;};
  },[]);
  const move = (i:number,direction:number) => {
    const ordered = [...pages];
    ordered.splice(i+direction,0,...ordered.splice(i,1));
    setMessage('');
    setPages(ordered);
  };
  const add = (more:File[]) => {
    if (!more.length || working) return;
    const issue = pageSelection([...pages.map(p=>p.file),...more]);
    setMessage(issue ?? '');
    if (!issue) setPages([...pages,...more.map(file=>({file,id:nextId.current++,turns:0}))]);
  };
  const submit = async () => {
    if (!pages.length || working) return;
    setMessage('');
    setWorking(true);
    try {
      const pdf = await joinInvoicePages(pages);
      if (alive.current) onReady(pdf,pages.length);
    } catch(error) {
      if (alive.current) {
        setMessage(error instanceof Error ? error.message : 'Не удалось собрать страницы.');
        setWorking(false);
      }
    }
  };
  const close = () => { alive.current = false; onClose(); };
  return <Modal title="Страницы одной накладной" onClose={close}
    subtitle="Расположите фото по порядку. Мы соберём их в один PDF до 15 МБ."
    footer={<>
      {message && <p className="w-full text-sm text-warn" role="alert">{message}</p>}
      <button type="button" className="btn" onClick={close}>Отмена</button>
      <button type="button" className="btn btn-primary" onClick={submit} disabled={working || pages.length < 2}>
        {working ? 'Собираем PDF…' : 'Распознать · '+pages.length+' стр.'}
      </button>
    </>}>
    <div className="space-y-3 p-3 sm:p-5" onDragOver={event=>event.preventDefault()}
      onDrop={event=>{event.preventDefault();event.stopPropagation();add(Array.from(event.dataTransfer.files));}}>
      <ol className="divide-y divide-line" aria-live="polite">
        {pages.map(({file,id,turns},i)=><li key={id} className="flex items-center gap-3 py-3">
          <PageImage file={file} turns={turns}/>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm" title={file.name}><strong>Лист {i+1}</strong> · {file.name}</p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <button type="button" className="btn px-3" aria-label={'Лист '+(i+1)+' выше'} disabled={working || i===0} onClick={()=>move(i,-1)}>↑</button>
              <button type="button" className="btn px-3" aria-label={'Лист '+(i+1)+' ниже'} disabled={working || i===pages.length-1} onClick={()=>move(i,1)}>↓</button>
              <button type="button" className="btn" aria-label={'Повернуть лист '+(i+1)} disabled={working}
                onClick={()=>setPages(pages.map(p=>p.id===id ? {...p,turns:(p.turns+1)%4} : p))}>Повернуть</button>
              <button type="button" className="link min-h-10 px-1" aria-label={'Убрать лист '+(i+1)} disabled={working}
                onClick={()=>{setMessage('');setPages(pages.filter(p=>p.id!==id));}}>Убрать</button>
            </div>
          </div>
        </li>)}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" disabled={working || pages.length>=10} onClick={()=>input.current?.click()}>Добавить фото</button>
        <span className="text-sm text-slate-600">JPG, PNG · от 2 до 10 страниц</span>
      </div>
      <input ref={input} type="file" multiple hidden accept="image/jpeg,image/png" onChange={e=>{
        add(Array.from(e.target.files ?? []));
        e.target.value='';
      }}/>
    </div>
  </Modal>;
}
