'use client';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { draw, place, PRESETS, toFile, type Crop, type Preset } from '@/lib/gov-image';
import { kb } from '@/lib/gov-jobs';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form';

const START: Crop = { zoom: 1, x: 0, y: 0 };
const SIZES = [['width', 'Width (pixels)', 50, 2000], ['height', 'Height (pixels)', 50, 2000], ['minKb', 'Smallest size (KB)', 0, 2000], ['maxKb', 'Largest size (KB)', 5, 4000]] as const;

/** Crops and sizes a photo, signature or thumb print to a form's exact rules. The picture is only cropped and resized. */
export function GovPhoto({ saves = true, start }: { /** False on the public page, where there is no account to save to. */ saves?: boolean; /** The size chosen at first. */ start?: string }) {
  const qc = useQueryClient();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [preset, setPreset] = useState<Preset>(PRESETS.find((p) => p.id === start) ?? PRESETS[0]);
  const [img, setImg] = useState<ImageBitmap | null>(null);
  const [crop, setCrop] = useState<Crop>(START);
  const [made, setMade] = useState<{ file: File; url: string } | null>(null);
  const custom = preset.id.startsWith('custom-');
  const sizesOk = SIZES.every(([k, , min, max]) => preset[k] >= min && preset[k] <= max) && preset.minKb < preset.maxKb;

  useEffect(() => {
    if (img && canvas.current && sizesOk) draw(canvas.current, img, preset, crop);
  }, [img, preset, crop, sizesOk]);
  useEffect(() => () => { if (made) URL.revokeObjectURL(made.url); }, [made]);

  const change = (next: Partial<Crop>) => { setCrop({ ...crop, ...next }); setMade(null); };
  const pick = async (file: File | undefined) => {
    if (!file) return;
    try {
      setImg(await createImageBitmap(file, { imageOrientation: 'from-image' }));
      setCrop(START);
      setMade(null);
    } catch {
      toast.error('This picture can’t be opened. Choose a JPG or PNG.');
    }
  };
  const make = useMutation({
    mutationFn: () => toFile(canvas.current!, preset),
    onSuccess: (file) => setMade({ file, url: URL.createObjectURL(file) }),
    onError: (e) => toast.error((e as Error).message),
  });
  const save = useMutation({
    mutationFn: () => api.gov.upload(made!.file, preset.kind, preset.label.replace('Another form: ', 'Other '), preset.id),
    onSuccess: () => {
      toast.success('Saved to your documents.');
      qc.invalidateQueries({ queryKey: keys.govDocuments });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const blurry = img && place(img, preset, crop, preset.kind === 'photo').scale > 1;

  return (
    <Card className="p-4">
      <h2 className="text-base font-semibold">Prepare a photo or signature</h2>
      <p className="mt-1 text-sm text-muted-foreground">Crops and resizes your own picture to the form’s rules, in your browser. Your face is never changed, and hidden data such as location is removed.</p>
      <div className="mt-4 grid gap-6 md:grid-cols-2">
        <div className="space-y-4">
          <Field label="What it is for" htmlFor="gov-preset">
            <Select id="gov-preset" value={preset.id} onChange={(e) => { setPreset(PRESETS.find((p) => p.id === e.target.value)!); setCrop(START); setMade(null); }}>
              {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </Select>
          </Field>
          {custom ? (
            <div className="grid grid-cols-2 gap-3">
              {SIZES.map(([k, label, min, max]) => (
                <Field key={k} label={label} htmlFor={`gov-${k}`}>
                  <Input id={`gov-${k}`} type="number" min={min} max={max} value={preset[k] || ''} onChange={(e) => { setPreset({ ...preset, [k]: Number(e.target.value) }); setMade(null); }} />
                </Field>
              ))}
            </div>
          ) : (
            <p className="text-sm">JPG, {preset.width} × {preset.height} pixels, {preset.minKb} to {preset.maxKb} KB.</p>
          )}
          {!sizesOk && <p role="alert" className="text-sm text-danger">Check the sizes. The smallest size must be below the largest.</p>}
          <ul className="list-disc space-y-1 pl-5 text-sm">{preset.tips.map((t) => <li key={t}>{t}</li>)}</ul>
          <p className="text-xs text-muted-foreground">
            {preset.source && <>Rules read on 24 December 2026: <a href={preset.source.url} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">{preset.source.label}<span className="sr-only"> (opens in a new tab)</span></a>. </>}
            Rules change, so check them against your notice.
          </p>
          <Field label="Your picture" htmlFor="gov-picture">
            <input id="gov-picture" type="file" accept="image/jpeg,image/png,image/webp" className="block w-full text-sm file:mr-3 file:min-h-10 file:cursor-pointer file:rounded-lg file:border file:border-solid file:border-input file:bg-card file:px-4 file:text-sm file:font-medium file:text-foreground" onChange={(e) => void pick(e.target.files?.[0])} />
          </Field>
        </div>
        <div>
          {img ? (
            <div className="space-y-3">
              <canvas ref={canvas} role="img" aria-label={`Preview of your ${preset.kind} as it will be sent`} className="mx-auto max-h-72 max-w-full border border-input bg-white" />
              {([['zoom', 'Zoom', 1, 4], ['x', 'Left to right', -1, 1], ['y', 'Up and down', -1, 1]] as const).map(([k, label, min, max]) => (
                <label key={k} className="flex items-center gap-3 text-sm">
                  <span className="w-24 shrink-0">{label}</span>
                  <input type="range" className="min-w-0 flex-1" min={min} max={max} step={0.01} value={crop[k]} onChange={(e) => change({ [k]: Number(e.target.value) })} />
                </label>
              ))}
              {blurry && <p className="text-sm text-warning">Your picture has fewer pixels than the form needs here, so it may look blurry. Zoom out or use a larger picture.</p>}
              <div role="status" className="text-sm">{made && `Ready: ${kb(made.file.size)}, inside the limit.`}</div>
              <div className="flex flex-wrap gap-2">
                {!made && <Button loading={make.isPending} disabled={!sizesOk} onClick={() => make.mutate()}>Make the file</Button>}
                {made && saves && <Button loading={save.isPending} onClick={() => save.mutate()}>Save to my documents</Button>}
                {made && <a className="inline-flex min-h-10 items-center px-2 text-sm font-medium text-primary underline underline-offset-2" href={made.url} download={made.file.name}>Download</a>}
              </div>
            </div>
          ) : (
            <div className="flex h-full min-h-40 items-center justify-center rounded-xl border border-dashed border-input/60 bg-subtle p-6 text-center text-sm text-muted-foreground">Choose a picture to see how it will look.</div>
          )}
        </div>
      </div>
    </Card>
  );
}
