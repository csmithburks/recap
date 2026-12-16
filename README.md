# Recap

A personal AI meeting-notes app for your laptop and phone. It records without adding a bot to the call, transcribes as you go, and turns your rough notes plus the transcript into clean, structured notes.

It's a plain web app (no build step), so one copy runs on both your computer and your iPhone, and you can install it like a normal app.

## What it does

- **Record without a bot.** Uses your mic, and on a computer it can also capture the call audio. You pick the meeting tab or your screen and tick **Share audio**.
- **Live transcript.** Audio goes to Gemini in clips (every 60 s by default) and is labelled **Me** / **Them** using which source was active. Chrome and Edge on a computer also show instant grey captions while Gemini catches up.
- **Your notes, enhanced.** Jot rough notes while you talk. When you stop, Recap merges them with the transcript using a template: General, 1:1, Networking/coffee chat, Customer discovery, Sales/BD, Job interview, Startup pitch, Stand-up or Class. You can also write your own templates.
- **Quick asks.** One tap for Action items, Follow-up email, Thank-you note, TL;DR, Decisions, Slack update, Open questions or Coach me. You can add your own.
- **Chat with a meeting**, or **Ask** across all your meetings or one folder. Answers cite the meeting they came from.
- **Folders, search, people.** Full-text search covers titles, notes, transcripts and attendees. People pages list every meeting with someone.
- **Google Calendar (optional).** Upcoming meetings appear on Home, and **Start notes** fills in the title and attendees.
- **Upload audio/video** (voice memos, Zoom recordings) or **paste a transcript**.
- **Share & export.** Copy as Markdown or plain text, email the notes, use the phone's share sheet, or download .md / .txt.
- **Sync laptop ↔ phone** through a private GitHub Gist you own. Edits merge record by record.
- **Works offline.** Notes are stored on the device. Audio recorded offline is queued and transcribed when you reconnect.
- Light and dark mode, keyboard shortcuts (Ctrl/⌘ K to search, Ctrl/⌘ . for a new note), and backup export/import.

## 1. Put it online (free, about 3 minutes)

Your phone needs an `https://` address to use the microphone. The easiest option is GitHub Pages:

1. On GitHub, create a new repository named `recap`. It can be private if you have GitHub Pro; otherwise make it public. The code contains no secrets, since your keys stay on your devices.
2. Click **Add file → Upload files** and drag in everything inside this folder (`index.html`, `styles.css`, `sw.js`, `manifest.webmanifest`, `js/`, `icons/`). Commit.
3. Go to **Settings → Pages**. Under Source choose **Deploy from a branch**, pick `main` and `/ (root)`, and save.
4. After a minute your app is live at `https://<your-username>.github.io/recap/`.

Other options: drag the folder onto <https://app.netlify.com/drop>, or for laptop-only use, run `python3 -m http.server 8000` in this folder and open <http://localhost:8000>.

## 2. Install it

- **iPhone:** open the URL in Safari, tap **Share → Add to Home Screen**.
- **Laptop (Chrome/Edge):** open the URL and click the install icon in the address bar.

## 3. Add your free Gemini key

Get a key at <https://aistudio.google.com/app/apikey>. In Recap go to **Settings → AI**, paste it and press **Test**. Recap lists the models your key can use and picks the newest Flash model. You can change the model there.

Free-tier limits change. If you see "rate limited", Recap waits and retries automatically; nothing is lost. Setting **Update the transcript** to 90–120 s uses fewer requests.

## 4. Sync your laptop and phone (optional)

1. Create a token at <https://github.com/settings/tokens/new?scopes=gist&description=Recap%20sync> with **only** the `gist` box ticked.
2. Paste it in **Settings → Sync** on your laptop. Recap creates a private gist called "Recap sync data".
3. On the laptop, tap **Copy setup code for another device**. On your phone, choose **Paste setup code**. This copies your Gemini key and token in one step.

Audio is never synced, only notes, transcripts, folders and templates.

## 5. Google Calendar (optional, about 5 minutes)

1. Go to <https://console.cloud.google.com/>, create a project, and enable the **Google Calendar API**.
2. Under **OAuth consent screen**, choose External. Fill in the app name, add yourself as a **test user**, and add the scope `.../auth/calendar.readonly`.
3. Under **Credentials → Create credentials → OAuth client ID**, choose **Web application**. Under **Authorized JavaScript origins**, add `https://<your-username>.github.io`.
4. Paste the client ID into **Settings → Google Calendar** and click **Connect**.

## Recording tips & limits

- **Video calls on a computer:** keep **Include computer audio** on. When the picker opens:
  - Google Meet or Teams in a browser: choose the meeting's **tab** and tick **Share tab audio**.
  - Zoom or Teams desktop app on Windows: choose **Entire screen** and tick **Share system audio**.
  - Mac: tab audio works in Chrome. For desktop apps, use the browser version of the call.
- **iPhone:** recording stops if you lock the phone or switch apps. This is an iOS rule for web apps. Recap keeps the screen awake while recording. For long in-person meetings you can instead record in Voice Memos and use **⋯ → Transcribe an audio/video file**.
- **Speaker labels** are Me/Them when computer audio is captured. For mic-only, in-person meetings they're Speaker 1/2, and you can ask the chat "who said X".
- Recap can't detect meetings automatically the way a native desktop app can. Calendar events show **Start notes** instead.

## Privacy

Everything lives in your browser's storage. Audio and text go only to Google's Gemini API using your key. Synced data goes only to your own private gist. **Settings → Erase this device** wipes local data.

## Files

```
index.html            app entry
styles.css            all styling (light/dark, phone/desktop)
sw.js                 offline cache — bump VERSION after editing files
js/app.js             shell, routing, shortcuts
js/recorder.js        mic + computer audio capture, 16 kHz WAV clips, Me/Them activity
js/transcriber.js     durable transcription queue with retries
js/gemini.js          Gemini REST client (models, JSON, streaming)
js/ai.js              prompts: enhance, quick asks, chat, ask-across
js/store.js, db.js    IndexedDB data layer, search, people, backup
js/sync.js            GitHub Gist sync
js/calendar.js        Google Calendar (read-only)
js/templates.js       built-in templates and quick asks
js/views/*            screens
```
