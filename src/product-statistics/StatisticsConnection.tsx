import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {Button} from '../design-check/v3/ui-app/components/Button';
import './connection.css';
const icons=require('../skills/layer-names/assets');
type StatisticsState={connected:boolean;queued:number;unsaved:number;unreadable:number;error:string|null;lastSentAt:string|null;alfaHub?:Record<string,string>};

export function StatisticsDiagnostics({client,open,onClose}:{client:any;open:boolean;onClose:()=>void}) {
  const state=useSyncExternalStore<StatisticsState>(client.subscribe,client.getState);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const node=dialog.current;if(!node)return;if(open&&!node.open)node.showModal();else if(!open&&node.open)node.close();},[open]);
  const problem:Record<string,string>={STATISTICS_QUOTA:'Приём временно ограничен сервером. События остаются в очереди; Apollo повторит отправку позже.',STATISTICS_TOKEN_REJECTED:'Сервер пока не принимает статистику. Сообщите команде Apollo.',STATISTICS_QUEUE_FULL:'Локальная очередь заполнена. Проверьте соединение и повторите отправку.',STATISTICS_RECEIPT_INVALID:'Сервер не подтвердил сохранение. События остаются в очереди.',STATISTICS_EVENT_CONFLICT:'Одно из событий требует проверки команды Apollo. Остальная очередь продолжит отправляться.'};
  return <dialog ref={dialog} className="apollo-skill-dialog apollo-product-statistics-dialog apollo-new" aria-labelledby="product-statistics-title" onClose={onClose}>
    <header className="apollo-skill-header"><h2 id="product-statistics-title">Статистика Apollo</h2><button type="button" className="apollo-skill-close" onClick={()=>dialog.current?.close()} aria-label="Закрыть статистику"><img src={icons.close} alt=""/></button></header>
    <div className="apollo-product-statistics-content">
      <p role="status">{state.connected?'Автоматическая отправка включена.':'Проверяем автоматическую отправку…'}</p>
      <p>В очереди: {state.queued}. Ожидают сохранения: {state.unsaved}.</p>
      <p>Последняя отправка в этом сеансе: {state.lastSentAt?new Date(state.lastSentAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}):'ещё не было'}.</p>
      <p>Отчёты доступны во вкладке Apollo в DS AB Playground.</p>
      {state.alfaHub&&<p role="status">{Object.entries(state.alfaHub).map(([name,value])=>name.toUpperCase()+' — '+({sent:'отправлено',disabled:'ключ не задан','key-rejected':'ключ отклонён','missing-context':'нет данных Figma'}[value]||'не отправлено')).join(', ')}</p>}
      {state.error&&<p role="alert">{problem[state.error]||'События ещё не отправлены. Проверьте соединение и повторите отправку.'}</p>}
      {state.unreadable>0&&<p role="alert">Не удалось прочитать записей: {state.unreadable}. Они сохранены в локальном хранилище.</p>}
      <div className="apollo-product-statistics-actions"><Button type="secondary" label="Повторить отправку" onPress={()=>void client.flush()}/></div>
    </div>
  </dialog>;
}

export function AlfaHubKeys({client,onClose}:{client:any;onClose:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [keys,setKeys]=useState<{dev:string;prod:string}|null>(null);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    const node=dialog.current;
    node?.showModal();
    let live=true;
    void client.readAlfaKeys().then((value:{dev:string;prod:string})=>{
      if(live)setKeys(value);
    },()=>{if(live)setError('Не удалось загрузить ключи. Откройте окно ещё раз.');});
    return ()=>{live=false;};
  },[client]);
  async function save(event:React.FormEvent) {
    event.preventDefault();
    if(!keys||saving)return;
    setSaving(true);
    setError('');
    try {
      await client.saveAlfaKeys(keys);
      dialog.current?.close();
    } catch {
      setError('Не удалось сохранить ключи. Проверьте, что в них нет пробелов, и повторите попытку.');
      setSaving(false);
    }
  }
  return <dialog ref={dialog} className="apollo-skill-dialog apollo-product-statistics-dialog apollo-new"
    aria-labelledby="alfa-hub-title" onClose={onClose} onCancel={event=>{if(saving)event.preventDefault();}}>
    <header className="apollo-skill-header"><h2 id="alfa-hub-title">Ключи Alfa Hub</h2></header>
    <form className="apollo-product-statistics-content" onSubmit={event=>void save(event)}>
      <p>Статистика отправляется в окружения с сохранёнными ключами.</p>
      <fieldset className="apollo-alfa-hub-fields" disabled={!keys||saving}>
        {(['dev','prod'] as const).map(name=><label key={name}>
          Ключ {name.toUpperCase()}
          <input type="password" autoComplete="off" spellCheck={false} maxLength={4096} value={keys?.[name]??''}
            onChange={event=>{const value=event.currentTarget.value;setKeys(current=>current&&{...current,[name]:value});}}/>
        </label>)}
      </fieldset>
      {error&&<p role="alert">{error}</p>}
      <div className="apollo-product-statistics-actions">
        <button className="apollo-alfa-hub-save" type="submit" disabled={!keys||saving}>Сохранить</button>
        <Button type="secondary" label="Отменить" onPress={()=>{if(!saving)dialog.current?.close();}}/>
      </div>
    </form>
  </dialog>;
}
