import { Analytics } from "@/components/landing/Analytics";
import { BizDev } from "@/components/landing/BizDev";
import { Closing } from "@/components/landing/Closing";
import { Hero } from "@/components/landing/Hero";
import { HrServices } from "@/components/landing/HrServices";
import { LandingPage } from "@/components/landing/LandingPage";
import { Modules } from "@/components/landing/Modules";
import { Ownership } from "@/components/landing/Ownership";
import { Pricing } from "@/components/landing/Pricing";
import { Problems } from "@/components/landing/Problems";
import { Recruitment } from "@/components/landing/Recruitment";

export default function HomePage() {
  return (
    <LandingPage>
      <Hero />
      <Problems />
      <Modules />
      <Recruitment />
      <HrServices />
      <BizDev />
      <Analytics />
      <Ownership />
      <Pricing />
      <Closing />
    </LandingPage>
  );
}
