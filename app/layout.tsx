import "./globals.css";

// Each exported document owns its own head, language and schema in PageRenderer.
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return children;
}
