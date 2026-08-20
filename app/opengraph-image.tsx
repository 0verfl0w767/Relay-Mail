import { ImageResponse } from "next/og";
import { getBranding } from "@/lib/server/branding";

export const alt = "Webmail preview";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const dynamic = "force-dynamic";

export default function OpenGraphImage() {
  const branding = getBranding();
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "72px", background: "#f7f9fc", color: "#101828", fontFamily: "Arial, sans-serif" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: "26px", maxWidth: "600px" }}>
        <div style={{ width: "86px", height: "86px", display: "flex", alignItems: "center", justifyContent: "center", borderRadius: "24px", background: "#0076ff" }}>
          <svg width="50" height="38" viewBox="0 0 50 38" fill="none"><rect x="2.5" y="2.5" width="45" height="33" rx="6" stroke="white" strokeWidth="5" /><path d="M5 8L25 23L45 8" stroke="white" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          <div style={{ fontSize: "62px", fontWeight: 800, letterSpacing: "-3px" }}>{branding.name}</div>
          <div style={{ color: "#475467", fontSize: "30px" }}>{branding.tagline}</div>
        </div>
      </div>
      <div style={{ width: "390px", height: "470px", display: "flex", flexDirection: "column", gap: "18px", padding: "34px", border: "1px solid #d8e0e9", borderRadius: "30px", background: "white", boxShadow: "0 24px 60px rgba(16, 24, 40, .10)" }}>
        {[0, 1, 2, 3, 4].map((item) => <div key={item} style={{ display: "flex", alignItems: "center", gap: "16px", padding: "14px", borderRadius: "16px", background: item === 1 ? "#eaf3ff" : "#f7f9fc" }}><div style={{ width: "42px", height: "42px", borderRadius: "13px", background: item === 1 ? "#0076ff" : "#e6ebf1" }} /><div style={{ display: "flex", flexDirection: "column", gap: "9px", flex: 1 }}><div style={{ width: "70%", height: "9px", borderRadius: "9px", background: item === 1 ? "#69aaf7" : "#c7d0dc" }} /><div style={{ width: "88%", height: "7px", borderRadius: "9px", background: "#e0e6ee" }} /></div></div>)}
      </div>
    </div>,
    size,
  );
}
