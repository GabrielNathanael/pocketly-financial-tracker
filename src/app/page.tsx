"use client";

import React from "react";
import { LandingHeader } from "@/components/landing/landing-header";
import { HeroSection } from "@/components/landing/hero-section";
import { FeaturesSection } from "@/components/landing/features-section";
import { FinalCtaSection } from "@/components/landing/final-cta-section";
import { LandingFooter } from "@/components/landing/landing-footer";

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-canvas text-foreground flex flex-col selection:bg-primary selection:text-primary-foreground overflow-x-hidden">
      {/* 1. Header Navbar */}
      <LandingHeader />

      {/* 2. Hero Section */}
      <HeroSection />

      {/* 4. Complete Features Grid */}
      <FeaturesSection />

      {/* 5. Final CTA Section */}
      <FinalCtaSection />

      {/* 6. Footer */}
      <LandingFooter />
    </div>
  );
}
