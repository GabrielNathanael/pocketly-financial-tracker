"use client";

import { MASCOT_MOODS, Mascot } from "@/components/ui/mascot";

export function PockyMoodGallery() {
  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <h1 className="text-2xl font-extrabold sm:text-3xl">Pocky mood preview</h1>
        <p className="text-sm text-muted-foreground">
          Static previews of every mood segment, including idle and sleepy.
        </p>
      </header>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {MASCOT_MOODS.map((mood) => (
          <article
            key={mood}
            aria-label={`Pocky mood: ${mood}`}
            className="glass rounded-2xl border border-border/60 p-3 sm:p-4"
          >
            <div className="flex h-32 items-center justify-center sm:h-36">
              <Mascot
                mood={mood}
                showTip={false}
                interactive={false}
                staticPreview
                className="w-24 sm:w-28"
              />
            </div>
            <h2 className="mt-2 text-center text-sm font-semibold capitalize">
              {mood}
            </h2>
          </article>
        ))}
      </div>
    </div>
  );
}
