"use client";

/**
 * TEMPORARY preview for the Pocky mascot (not linked from nav).
 * Delete once placements are decided.
 */
import React, { useState } from "react";
import { Mascot, type MascotMood } from "@/components/ui/mascot";

const MOODS: MascotMood[] = [
  "happy",
  "idle",
  "surprised",
  "worried",
  "proud",
  "celebrate",
  "trophy",
  "sleepy",
  "search",
  "shrug",
  "alarm",
  "peek",
];

export default function MascotPreviewPage() {
  const [mood, setMood] = useState<MascotMood>("happy");

  return (
    <main className="min-h-screen bg-canvas flex flex-col items-center justify-center gap-8 p-6 pt-24">
      <div className="text-center">
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
          Preview Pocky (sementara)
        </h1>
        <p className="text-sm text-foreground-secondary mt-1">
          Animasi dari EffectCraft (Lottie). Elus Pocky (klik/tahan-geser) buat nampilin reaksi pet, klik biasa buat ganti mood, atau pilih mood langsung di bawah.
        </p>
      </div>

      <div className="mt-16">
        <Mascot mood={mood} onMoodChange={setMood} className="w-64" />
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2">
        {MOODS.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMood(m)}
            className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-colors ${
              mood === m
                ? "bg-[var(--token-primary)] text-white border-transparent"
                : "glass-soft text-foreground-secondary border-border hover:text-foreground"
            }`}
          >
            {m}
          </button>
        ))}
      </div>
    </main>
  );
}
