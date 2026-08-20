import { LoginScreen } from "@/components/login-screen";
import { getBranding } from "@/lib/server/branding";

export default function LoginPage() {
  const branding = getBranding();
  return <LoginScreen brandName={branding.name} tagline={branding.tagline} />;
}
