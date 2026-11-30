export type PushPayload = { id?: string; kind?: string; payload?: Record<string, unknown> };
const PUSH_HOST_SUFFIXES = ["fcm.googleapis.com","push.services.mozilla.com","notify.windows.com","push.apple.com"];

export function isAllowedPushEndpoint(value: unknown): boolean {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false;
    const host = url.hostname.toLowerCase();
    return PUSH_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith("." + suffix));
  } catch { return false; }
}
const clean = (value: unknown, max = 90) => String(value ?? "").replace(/\s+/g," ").trim().slice(0,max);

export function buildPushMessage(row: PushPayload, publicBaseUrl: string) {
  const payload = row.payload || {};
  const match = (payload.match && typeof payload.match === "object" ? payload.match : {}) as Record<string,unknown>;
  const event = (payload.event && typeof payload.event === "object" ? payload.event : {}) as Record<string,unknown>;
  let title = "SANTA Live", body = "È disponibile un nuovo aggiornamento della partita.";
  if (row.kind === "convocati") {
    title = "Convocati pubblicati"; body = "È disponibile la lista ufficiale dei convocati del Sant'Albino.";
  } else if (row.kind === "formazioni") {
    title = "Formazioni ufficiali"; body = "Sono state pubblicate le formazioni ufficiali della partita.";
  } else if (row.kind === "event") {
    const type = clean(event.type,32);
    const titles: Record<string,string> = {
      kickoff:"Calcio d'inizio",goal:"GOOOL! Rete!",yellow:"Ammonizione",red:"Espulsione",sub:"Sostituzione",
      foul:"Fallo",save:"Parata",miss:"Occasione",shot:"Tiro",crossbar:"Traversa",corner:"Calcio d'angolo",
      freekick:"Calcio di punizione",offside:"Fuorigioco",injury:"Infortunio",note:"Aggiornamento",
      halftime:"Intervallo",secondhalf:"Inizio secondo tempo",fulltime:"Fine partita",mvp:"Migliore in campo"
    };
    title = titles[type] || "Aggiornamento cronaca";
    const teamKey = clean(event.team,12), team = clean(match[teamKey],70);
    const minute = clean(event.min,12), player = clean(event.player || event.scorer || event.name,70);
    const incoming = clean(event.inn,60), outgoing = clean(event.out,60);
    const details: string[] = [];
    if (minute) details.push(minute + "′");
    if (type === "sub") {
      const change = [outgoing ? "esce " + outgoing : "",incoming ? "entra " + incoming : ""].filter(Boolean).join(", ");
      if (change) details.push(change);
    } else if (player) details.push(player);
    if (event.kind === "autogol") details.push("autogol");
    if (type === "red" && event.kind === "doppio") details.push("doppia ammonizione");
    if (type === "mvp" && event.votes) details.push(clean(event.votes,10) + " voti");
    if (type === "note" && event.note) details.push(clean(event.note,130));
    if (type === "kickoff") details.push([clean(match.home,60),clean(match.away,60)].filter(Boolean).join(" vs "));
    if (team) details.push(team);
    body = details.join(" · ") || "La cronaca della partita è stata aggiornata.";
  }
  const path = clean(payload.path,240) || "home.html";
  const url = new URL(path,publicBaseUrl).toString();
  const id = clean(row.id,80) || clean(event.id,80) || crypto.randomUUID();
  return { title, body, url, tag:"santalive-"+id, timestamp:Date.now() };
}
