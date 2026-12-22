import { Activity } from './Activity';
import { BotPanel } from './Sources';

/** Settings: the Telegram digest bot and the activity log (Job Hunt keeps setup and activity here too). */
export function Settings() {
  return (
    <section className="stack">
      <header className="page-head">
        <h2>Settings</h2>
        <p className="muted">The Telegram bot that sends your daily digest, and what the app has been doing.</p>
      </header>
      <BotPanel />
      <Activity />
    </section>
  );
}
