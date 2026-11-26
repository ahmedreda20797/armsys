// src/components/shared/PhotoCropDialog.tsx
'use client';

// ══════════════════════════════════════════════════════════════
//  PhotoCropDialog — §USER-PHOTO the ONE crop-and-upload surface
//
//  Shared by the self-service profile page (/api/profile/photo) and
//  the manager profile dialog (/api/profiles/[userId]/photo) — the
//  SAME crop UX and the SAME server pipeline (pick → zoom
//  (الحجم داخل الإيقونة) → drag → canvas square → server re-encode
//  to a 256×256 WebP avatar). `uploadUrl` selects the endpoint; the
//  authorization lives server-side, never here.
// ══════════════════════════════════════════════════════════════

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Loader2, RotateCcw, ZoomIn } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { authFetch } from '@/lib/api-fetch';

const CANVAS_PX = 512;   // internal render size (2× the CSS preview)
const VIEW_PX = 240;     // on-screen square

export function PhotoCropDialog({
  open,
  onOpenChange,
  imageSrc,
  uploadUrl = '/api/profile/photo',
  savedMessage = 'تم تحديث الصورة الشخصية',
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  imageSrc: string | null;
  /** The server upload endpoint — self service by default; manager
   *  edits pass /api/profiles/[userId]/photo. */
  uploadUrl?: string;
  savedMessage?: string;
  onSaved: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [uploading, setUploading] = useState(false);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; baseX: number; baseY: number } | null>(null);

  const drawCanvas = useCallback((
    img: HTMLImageElement, z: number, off: { x: number; y: number },
  ) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, CANVAS_PX, CANVAS_PX);
    // Cover base scale — the image always fills the square at zoom 1.
    const cover = Math.max(CANVAS_PX / img.naturalWidth, CANVAS_PX / img.naturalHeight);
    const scale = cover * z;
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    // Clamp the pan so the square is never uncovered.
    const maxX = Math.max(0, (drawW - CANVAS_PX) / 2);
    const maxY = Math.max(0, (drawH - CANVAS_PX) / 2);
    const cx = Math.min(maxX, Math.max(-maxX, off.x));
    const cy = Math.min(maxY, Math.max(-maxY, off.y));
    ctx.drawImage(img, (CANVAS_PX - drawW) / 2 + cx, (CANVAS_PX - drawH) / 2 + cy, drawW, drawH);
  }, []);

  // Load the picked file into an <img> once it changes.
  useEffect(() => {
    if (!imageSrc) { imgRef.current = null; return; }
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      drawCanvas(img, 1, { x: 0, y: 0 });
    };
    img.src = imageSrc;
  }, [imageSrc, drawCanvas]);

  const handleZoom = useCallback((next: number) => {
    setZoom(next);
    if (imgRef.current) drawCanvas(imgRef.current, next, offset);
  }, [drawCanvas, offset]);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, baseX: offset.x, baseY: offset.y };
  }, [offset]);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || !imgRef.current) return;
    // Screen px → canvas px (the canvas renders 2× its CSS box).
    const ratio = CANVAS_PX / VIEW_PX;
    const dx = (e.clientX - drag.startX) * ratio;
    const dy = (e.clientY - drag.startY) * ratio;
    const next = { x: drag.baseX + dx, y: drag.baseY + dy };
    setOffset(next);
    drawCanvas(imgRef.current, zoom, next);
  }, [drawCanvas, zoom]);

  const handlePointerUp = useCallback(() => { dragRef.current = null; }, []);

  const handleReset = useCallback(() => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    if (imgRef.current) drawCanvas(imgRef.current, 1, { x: 0, y: 0 });
  }, [drawCanvas]);

  const handleSave = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas || !imgRef.current) return;
    setUploading(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('canvas export failed');
      const form = new FormData();
      form.append('file', new File([blob], 'avatar.png', { type: 'image/png' }));
      const res = await authFetch(uploadUrl, { method: 'POST', body: form });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error ?? 'تعذر رفع الصورة');
      }
      toast.success(savedMessage);
      onSaved();
      onOpenChange(false);
    } catch (err) {
      toast.error((err as Error)?.message || 'تعذر رفع الصورة');
    } finally {
      setUploading(false);
    }
  }, [onOpenChange, onSaved, uploadUrl, savedMessage]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-slate-900 border-slate-700/60 max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-sm font-bold text-slate-100">ضبط الصورة الشخصية</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col items-center gap-4 py-2">
          <div
            className="relative rounded-full overflow-hidden ring-2 ring-brand-500/40 shadow-lg shadow-black/40"
            style={{ width: VIEW_PX, height: VIEW_PX }}
          >
            <canvas
              ref={canvasRef}
              width={CANVAS_PX}
              height={CANVAS_PX}
              className="touch-none cursor-grab active:cursor-grabbing"
              style={{ width: VIEW_PX, height: VIEW_PX }}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            />
          </div>

          {/* Zoom — حجم الصورة داخل الإيقونة */}
          <div className="w-full space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span className="flex items-center gap-1"><ZoomIn className="size-3.5" /> حجم الصورة</span>
              <span className="font-mono tabular-nums">{Math.round(zoom * 100)}%</span>
            </div>
            <Slider
              value={[zoom]}
              onValueChange={(v) => handleZoom(v[0] ?? 1)}
              min={1}
              max={3}
              step={0.05}
              aria-label="حجم الصورة"
              disabled={!imageSrc}
            />
          </div>

          <p className="text-[10px] text-slate-500 text-center leading-relaxed">
            اسحب الصورة لتحديد موضعها، واستخدم المؤشر لضبط حجمها داخل الإطار الدائري.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleReset} disabled={!imageSrc}
            className="gap-1.5 border-slate-700/60 text-slate-300 hover:text-white">
            <RotateCcw className="size-3.5" /> إعادة ضبط
          </Button>
          <div className="flex-1" />
          <Button size="sm" onClick={() => void handleSave()} disabled={!imageSrc || uploading}
            className="gap-1.5 bg-brand-600 hover:bg-brand-700 text-white">
            {uploading ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
            حفظ الصورة
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
