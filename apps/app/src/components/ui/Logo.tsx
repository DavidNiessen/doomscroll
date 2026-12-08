import { cn } from './cn';

/**
 * The app icon, from `public/logo.svg`. Resolved against the base URL, so
 * it is found wherever the app is served from: the root inside Tauri, a
 * folder of the website for the demo.
 */
export const LOGO_URL = `${import.meta.env.BASE_URL}logo.svg`;

/** The app icon as a decorative image; the text around it names the app. */
export function Logo({ className }: { className?: string }) {
  return <img src={LOGO_URL} alt="" className={cn(className)} />;
}
