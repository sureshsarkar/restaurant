import { useRef, useState } from 'react';
import { ImagePlus, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { uploadApi } from '@/services/api';
import { errorMessage } from '@/utils/errors';

/** Controlled multi-image uploader. value: [{url, publicId}] */
export default function ImageUpload({ value = [], onChange, folder, max = 1, label = 'Add image' }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) return toast.error('Image must be under 3 MB');
    setBusy(true);
    try { onChange([...value, await uploadApi.image(file, folder)].slice(0, max)); }
    catch (err) { toast.error(errorMessage(err, 'Upload failed')); } finally { setBusy(false); }
  };

  return (
    <div className="flex flex-wrap gap-3">
      {value.map((img, i) => (
        <div key={img.url} className="relative h-20 w-20 overflow-hidden rounded-lg border dark:border-neutral-700">
          <img src={img.url} alt="" className="h-full w-full object-cover" />
          <button type="button" aria-label="Remove image" onClick={() => onChange(value.filter((_, j) => j !== i))}
            className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white"><X className="h-3 w-3" /></button>
        </div>
      ))}
      {value.length < max && (
        <button type="button" onClick={() => input.current?.click()} disabled={busy}
          className="grid h-20 w-20 place-items-center rounded-lg border-2 border-dashed text-xs text-neutral-500 hover:border-brand-500 dark:border-neutral-700">
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <span className="flex flex-col items-center gap-1"><ImagePlus className="h-5 w-5" />{label}</span>}
        </button>
      )}
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={pick} />
    </div>
  );
}
