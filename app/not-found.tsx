import { fonts } from "./fonts";
import { Brand } from "@/components/site/SiteChrome";
export default function NotFound() {
  return (
    <html lang="en" className={fonts}>
      <head>
        <title>Page not found | WatermarkRemoverNow</title>
      </head>
      <body>
        <main className="not-found wrap">
          <Brand />
          <h1>Page not found</h1>
          <p>That link may have moved. Your editor is right here.</p>
          <a className="button primary" href="/">
            Open editor
          </a>
        </main>
      </body>
    </html>
  );
}
