/** Admin → Website: the texts, pictures, trainers and reviews of the public website at /. */
import { type WebsiteContent, websiteSchema } from '@gym/shared';
import { type FormEvent, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { useSession } from '../auth';
import { useT } from '../i18n';
import { LoadError, Skeleton, useLoad, useToast } from '../ui';

const imgUrl = (id: string) => `/img/${id}.jpg`;
const MAX_DATA_URL = 470_000;

/** Shrink a picture to a JPEG data URL that fits the server limit (longest side `side` px). */
async function shrink(file: File, side: number): Promise<string> {
  const bmp = await createImageBitmap(file);
  let scale = Math.min(1, side / Math.max(bmp.width, bmp.height));
  for (let i = 0; i < 6; i++) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * scale)); c.height = Math.max(1, Math.round(bmp.height * scale));
    const g = c.getContext('2d'); if (!g) break;
    g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    for (const q of [0.82, 0.7, 0.6]) {
      const url = c.toDataURL('image/jpeg', q);
      if (url.length <= MAX_DATA_URL) return url;
    }
    scale *= 0.75;
  }
  throw new ApiError(413, 'web.imageBig');
}

type Form = Omit<WebsiteContent, 'facilities' | 'updatedAt'> & { facilities: string };

export function WebsitePage() {
  const { data, error, reload } = useLoad(() => api('website.get').then(r => r.content));
  if (error) return <LoadError error={error} retry={reload} />;
  if (!data) return <Skeleton rows={6} />;
  return <Editor initial={data} />;
}

function Editor({ initial }: { initial: WebsiteContent }) {
  const t = useT(), toast = useToast(), { settings } = useSession();
  const [f, setF] = useState<Form>({ ...initial, facilities: initial.facilities.join('\n') });
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [uploading, setUploading] = useState('');
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF(x => ({ ...x, [k]: v }));

  async function upload(files: FileList | null, side: number, slot: string): Promise<string[]> {
    if (!files?.length) return [];
    setErr(''); setUploading(slot);
    const ids: string[] = [];
    try {
      for (const file of Array.from(files)) ids.push((await api('website.image', { dataUrl: await shrink(file, side) })).id);
    } catch (e) {
      setErr(e instanceof ApiError ? t(e.code, e.vars) : t('web.imageBig'));
    } finally { setUploading(''); }
    return ids;
  }

  async function save(e: FormEvent) {
    e.preventDefault(); setErr('');
    const input = { ...f, facilities: f.facilities.split('\n').map(s => s.trim()).filter(Boolean) };
    const r = websiteSchema.safeParse(input);
    if (!r.success) {
      const i = r.error.issues[0];
      setErr(`${String(i?.path.join(' › ') ?? '')}: ${t(i?.message.startsWith('validation.') ? i.message : 'validation.invalid')}`);
      return;
    }
    setBusy(true);
    try { await api('website.save', r.data); toast(t('web.saved')); } catch (x) { setErr(x instanceof ApiError ? t(x.code, x.vars) : t('common.error')); } finally { setBusy(false); }
  }

  return (
    <form className="stack webedit" noValidate onSubmit={e => void save(e)}>
      <div className="row">
        <p className="muted grow">{t('web.help')}</p>
        <a className="btn ghost" href="/" target="_blank" rel="noopener">{t('web.open')} ↗</a>
      </div>

      <section className="card stack">
        <h2>{t('web.texts')}</h2>
        <label className="field"><span>{t('web.heroTitle')}</span><input value={f.heroTitle} maxLength={80} placeholder={t('web.heroTitlePh', { gym: settings.name })} onChange={e => set('heroTitle', e.target.value)} /></label>
        <label className="field"><span>{t('web.heroText')}</span><input value={f.heroText} maxLength={240} onChange={e => set('heroText', e.target.value)} /></label>
        <label className="field"><span>{t('web.about')}</span><textarea rows={5} value={f.about} maxLength={1500} onChange={e => set('about', e.target.value)} /></label>
        <label className="field"><span>{t('web.facilities')}</span><textarea rows={5} value={f.facilities} placeholder={t('web.facilitiesPh')} onChange={e => set('facilities', e.target.value)} /></label>
        <label className="field"><span>{t('web.meta')}</span><input value={f.metaDescription} maxLength={160} onChange={e => set('metaDescription', e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={f.trialOn} onChange={e => set('trialOn', e.target.checked)} />{t('web.trialOn')}</label>
      </section>

      <section className="card stack">
        <h2>{t('web.images')}</h2>
        <div className="grid2">
          <OnePic label={t('web.logo')} id={f.logoImageId} busy={uploading === 'logo'} onPick={async fl => { const [id] = await upload(fl, 512, 'logo'); if (id) set('logoImageId', id); }} onRemove={() => set('logoImageId', '')} />
          <OnePic label={t('web.hero')} id={f.heroImageId} busy={uploading === 'hero'} onPick={async fl => { const [id] = await upload(fl, 1800, 'hero'); if (id) set('heroImageId', id); }} onRemove={() => set('heroImageId', '')} />
        </div>
        <h3>{t('web.gallery')}</h3>
        <ul className="picgrid">
          {f.galleryIds.map(id => (
            <li key={id}><img src={imgUrl(id)} alt="" /><button type="button" className="btn ghost sm" onClick={() => set('galleryIds', f.galleryIds.filter(x => x !== id))}>{t('web.remove')}</button></li>
          ))}
        </ul>
        <FilePick label={uploading === 'gallery' ? t('web.uploading') : `+ ${t('web.addPhotos')}`} multiple disabled={!!uploading || f.galleryIds.length >= 24}
          onPick={async fl => { const ids = await upload(fl, 1600, 'gallery'); if (ids.length) setF(x => ({ ...x, galleryIds: [...x.galleryIds, ...ids].slice(0, 24) })); }} />
      </section>

      <section className="card stack">
        <h2>{t('web.trainers')}</h2>
        {f.trainers.map((tr, i) => {
          const put = (v: Partial<typeof tr>) => set('trainers', f.trainers.map((x, j) => (j === i ? { ...x, ...v } : x)));
          return (
            <fieldset key={i} className="sub">
              <div className="grid2">
                <label className="field"><span>{t('web.trainerName')}</span><input value={tr.name} maxLength={40} onChange={e => put({ name: e.target.value })} /></label>
                <label className="field"><span>{t('web.trainerTitle')}</span><input value={tr.title} maxLength={40} onChange={e => put({ title: e.target.value })} /></label>
              </div>
              <label className="field"><span>{t('web.trainerBio')}</span><textarea rows={2} value={tr.bio} maxLength={300} onChange={e => put({ bio: e.target.value })} /></label>
              <OnePic label={t('web.photo')} id={tr.imageId} small busy={uploading === `tr${i}`} onPick={async fl => { const [id] = await upload(fl, 640, `tr${i}`); if (id) put({ imageId: id }); }} onRemove={() => put({ imageId: '' })} />
              <div className="row end"><button type="button" className="btn ghost sm" onClick={() => set('trainers', f.trainers.filter((_, j) => j !== i))}>{t('web.remove')}</button></div>
            </fieldset>
          );
        })}
        {f.trainers.length < 12 && <div><button type="button" className="btn ghost" onClick={() => set('trainers', [...f.trainers, { name: '', title: '', bio: '', imageId: '' }])}>+ {t('web.addTrainer')}</button></div>}
      </section>

      <section className="card stack">
        <h2>{t('web.reviews')}</h2>
        {f.testimonials.map((q, i) => {
          const put = (v: Partial<typeof q>) => set('testimonials', f.testimonials.map((x, j) => (j === i ? { ...x, ...v } : x)));
          return (
            <fieldset key={i} className="sub">
              <label className="field"><span>{t('web.reviewName')}</span><input value={q.name} maxLength={40} onChange={e => put({ name: e.target.value })} /></label>
              <label className="field"><span>{t('web.reviewText')}</span><textarea rows={2} value={q.text} maxLength={300} onChange={e => put({ text: e.target.value })} /></label>
              <div className="row end"><button type="button" className="btn ghost sm" onClick={() => set('testimonials', f.testimonials.filter((_, j) => j !== i))}>{t('web.remove')}</button></div>
            </fieldset>
          );
        })}
        {f.testimonials.length < 12 && <div><button type="button" className="btn ghost" onClick={() => set('testimonials', [...f.testimonials, { name: '', text: '' }])}>+ {t('web.addReview')}</button></div>}
      </section>

      <section className="card stack">
        <h2>{t('web.contact')}</h2>
        <p className="muted">{t('web.contactHelp')}</p>
        <label className="field"><span>{t('web.mapUrl')}</span><input type="url" dir="ltr" value={f.mapUrl} maxLength={400} placeholder="https://maps.app.goo.gl/…" onChange={e => set('mapUrl', e.target.value)} /><small className="muted">{t('web.mapHelp')}</small></label>
      </section>

      {err && <p className="banner bad" role="alert">{err}</p>}
      <div className="row end sticky-save">
        <button className="btn primary" disabled={busy || !!uploading}>{busy ? t('common.saving') : t('common.save')}</button>
      </div>
    </form>
  );
}

function FilePick({ label, onPick, multiple, disabled }: { label: string; onPick(f: FileList | null): void; multiple?: boolean; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <span>
      <button type="button" className="btn ghost" disabled={disabled} onClick={() => ref.current?.click()}>{label}</button>
      <input ref={ref} type="file" accept="image/*" multiple={multiple} hidden onChange={e => { onPick(e.target.files); e.target.value = ''; }} />
    </span>
  );
}

function OnePic({ label, id, busy, small, onPick, onRemove }: { label: string; id: string; busy: boolean; small?: boolean; onPick(f: FileList | null): void; onRemove(): void }) {
  const t = useT();
  return (
    <div className={`onepic${small ? ' small' : ''}`}>
      <b>{label}</b>
      {id ? <img src={imgUrl(id)} alt="" /> : <span className="nopic" aria-hidden="true">🖼️</span>}
      <div className="row">
        <FilePick label={busy ? t('web.uploading') : id ? t('common.edit') : `+ ${t('common.add')}`} disabled={busy} onPick={onPick} />
        {id && <button type="button" className="btn ghost sm" onClick={onRemove}>{t('web.remove')}</button>}
      </div>
    </div>
  );
}
