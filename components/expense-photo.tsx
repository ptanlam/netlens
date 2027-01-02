"use client";

import * as React from "react";
import { Camera } from "lucide-react";
import { toast } from "sonner";
import type { Expense } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

/** Under the server's limit (`MAX_PHOTO_CHARS` in `app/actions.ts`); `0032` says why there is one. */
const MAX_CHARS = 90_000;
/** Longest side and JPEG quality, tried in turn until the photo fits. */
const STEPS: [number, number][] = [[1400, 0.7], [1200, 0.6], [1000, 0.55], [800, 0.5], [600, 0.45], [400, 0.4]];

const photoUrl = (e: Expense) => `/api/expense-photo/${e.id}?v=${encodeURIComponent(e.photo_at ?? "")}`;

/** The picked photo as a small JPEG: big enough to read a receipt, whatever the camera gave. */
async function shrinkPhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    for (const [side, quality] of STEPS) {
      const k = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * k));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * k));
      // JPEG has no transparency: without this a clear background turns black.
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/jpeg", quality);
      if (data.length <= MAX_CHARS) return data;
    }
    throw new Error("too big");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The form's photo. Submits the hidden `photo` field: "" leaves it as it is, "remove" drops
 *  it, and a data: URL is a new one. */
export function PhotoField({ expense }: { expense?: Expense }) {
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [value, setValue] = React.useState("");
  const saved = expense?.photo_at ? photoUrl(expense) : undefined;
  const picked = value.startsWith("data:");
  const preview = picked ? value : value === "remove" ? undefined : saved;
  return (
    <div className="grid gap-2 sm:col-span-2">
      <Label htmlFor="expense-photo">Photo (optional)</Label>
      <div className="flex items-center gap-3">
        {preview && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="The photo on this expense" data-photo className="size-14 rounded-lg border border-divider object-cover" />
        )}
        <input
          ref={fileRef} id="expense-photo" type="file" className="sr-only"
          // Named types rather than image/*: an iPhone then hands over a JPEG instead of a HEIC.
          accept="image/jpeg,image/png,image/webp"
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (!file) return;
            try {
              setValue(await shrinkPhoto(file));
            } catch {
              toast.error("Couldn't read that photo. Try a JPEG or PNG.");
            }
          }}
        />
        <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
          <Camera className="size-3.5" />
          {preview ? "Replace" : "Add photo"}
        </Button>
        {preview && (
          <Button type="button" variant="ghost" size="sm" onClick={() => setValue(picked || !saved ? "" : "remove")}>
            {picked && saved ? "Undo" : "Remove"}
          </Button>
        )}
        {value === "remove" && <Button type="button" variant="ghost" size="sm" onClick={() => setValue("")}>Undo</Button>}
      </div>
      <input type="hidden" name="photo" value={value} />
    </div>
  );
}

/** A row's photo, small. Opens it full size. */
export function PhotoThumb({ expense, name }: { expense: Expense; name: string }) {
  const src = photoUrl(expense);
  return (
    <Dialog>
      <DialogTrigger
        aria-label={`Open the photo of ${name}`}
        className="relative size-8 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-divider outline-none after:absolute after:-inset-1 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" loading="lazy" data-photo className="size-full object-cover" />
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader><DialogTitle>{name}</DialogTitle></DialogHeader>
        <div className="overflow-hidden rounded-xl">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={`Photo of ${name}`} data-photo className="mx-auto max-h-[70vh] max-w-full object-contain" />
        </div>
      </DialogContent>
    </Dialog>
  );
}
