// Optional Google Calendar connection (read-only) so upcoming meetings show on Home and
// notes start pre-filled with title + attendees. Uses your own free Google OAuth client ID.
import { getSettings, setSettings } from './settings.js';

let token = null, tokenExp = 0, gisLoaded = null, client = null;
const SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';

function loadGis() {
  if (gisLoaded) return gisLoaded;
  gisLoaded = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = resolve; s.onerror = () => { gisLoaded = null; reject(new Error('Could not load Google sign-in.')); };
    document.head.append(s);
  });
  return gisLoaded;
}

export const calendarConfigured = () => !!getSettings().googleClientId;
export const calendarConnected = () => !!getSettings().calendarConnected;

export async function connectCalendar({ interactive = true } = {}) {
  const clientId = getSettings().googleClientId;
  if (!clientId) throw new Error('Add a Google OAuth client ID in Settings first.');
  await loadGis();
  return new Promise((resolve, reject) => {
    client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope: SCOPE,
      callback: r => {
        if (r.error) { reject(new Error(r.error_description || r.error)); return; }
        token = r.access_token; tokenExp = Date.now() + (r.expires_in - 60) * 1000;
        setSettings({ calendarConnected: true });
        resolve(true);
      },
      error_callback: e => reject(new Error(e.message || 'Google sign-in was closed.')),
    });
    client.requestAccessToken({ prompt: interactive ? '' : 'none' });
  });
}
export function disconnectCalendar() {
  try { token && window.google?.accounts.oauth2.revoke(token); } catch {}
  token = null; setSettings({ calendarConnected: false });
}

export async function upcomingEvents({ hoursBack = 2, hoursAhead = 36 } = {}) {
  if (!calendarConnected()) return [];
  if (!token || Date.now() > tokenExp) {
    try { await connectCalendar({ interactive: false }); } catch { return { needsAuth: true }; }
  }
  const tMin = new Date(Date.now() - hoursBack * 36e5).toISOString();
  const tMax = new Date(Date.now() + hoursAhead * 36e5).toISOString();
  const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=25&timeMin=${encodeURIComponent(tMin)}&timeMax=${encodeURIComponent(tMax)}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401) { token = null; return { needsAuth: true }; }
  if (!res.ok) throw new Error('Google Calendar error ' + res.status);
  const j = await res.json();
  return (j.items || [])
    .filter(e => e.start?.dateTime && e.status !== 'cancelled' && !(e.attendees || []).some(a => a.self && a.responseStatus === 'declined'))
    .map(e => ({
      id: e.id, title: e.summary || '(No title)',
      start: Date.parse(e.start.dateTime), end: Date.parse(e.end?.dateTime || e.start.dateTime),
      link: e.hangoutLink || (e.conferenceData?.entryPoints || []).find(p => p.entryPointType === 'video')?.uri || '',
      attendees: (e.attendees || []).filter(a => !a.self && !a.resource).map(a => ({ name: a.displayName || a.email.split('@')[0], email: a.email })),
    }));
}
