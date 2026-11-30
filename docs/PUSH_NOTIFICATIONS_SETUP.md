# Configurazione notifiche push SANTA Live

Web Push usa il Service Worker PWA e una Edge Function Supabase. Non richiede un servizio commerciale esterno.

## Secrets Supabase

Dopo il merge e l'applicazione della migrazione, configurare in Supabase → Edge Functions → Secrets:

- `PUSH_VAPID_PUBLIC_KEY`
- `PUSH_VAPID_PRIVATE_KEY`
- `PUSH_VAPID_SUBJECT` = `https://asdsantalbinocalcio1986-lang.github.io/santalbino-live/`
- `PUSH_DISPATCH_SECRET` = stringa casuale lunga almeno 32 byte

`SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` sono lette solo lato Edge Function e non vanno mai inserite nel frontend o nel repository.

Generare una coppia VAPID una sola volta da un terminale attendibile:
```bash
npx web-push generate-vapid-keys
```
Copiare le chiavi direttamente nei Secrets Supabase. Non inviarle in chat, non inserirle nei file e non rigenerarle dopo l'attivazione: cambiare coppia invalida le sottoscrizioni esistenti.

Generare anche `PUSH_DISPATCH_SECRET` (ad esempio `openssl rand -hex 32`) e salvarlo nei Secrets della funzione.

La Edge Function `santalbino-push` deve essere distribuita con `verify_jwt=false` (Dashboard o `supabase functions deploy santalbino-push --no-verify-jwt`): le azioni pubbliche usano il consenso e il controllo dell'origine, mentre `dispatch_pending` verifica obbligatoriamente `PUSH_DISPATCH_SECRET`. Non rimuovere questo controllo.

## Supabase Vault

Il job `pg_cron` legge il segreto interno da Vault. Dopo aver configurato `PUSH_DISPATCH_SECRET` nei Secrets della Edge Function, salvare lo stesso valore in Supabase SQL Editor:
```sql
select vault.create_secret('INCOLLARE_QUI_IL_VALORE_DI_PUSH_DISPATCH_SECRET', 'santalbino_push_dispatch_secret');
```
Il valore è segreto: eseguire il comando solo nella dashboard, non condividerlo e non inserirlo nel repository. Se il nome esiste già, aggiornare il secret esistente invece di crearne un duplicato.

## Flusso e sicurezza

- La Home pubblica richiede il consenso esplicito; il browser chiede il permesso solo dopo il clic.
- La tabella delle sottoscrizioni non è accessibile tramite Data API ad anon/authenticated; solo la Edge Function usa la service role.
- Il client conserva un token casuale locale; il database memorizza solo il suo hash per disattivare la singola iscrizione.
- Il trigger crea una coda idempotente per ogni nuovo evento salvato in `live_state` e per le nuove pubblicazioni ufficiali di convocati/formazioni. `live_test_state` non è collegata al trigger.
- Le correzioni di eventi esistenti, le bozze e le modifiche non pubblicate non generano notifiche.
- Il trigger prova a inviare subito dopo il commit; il job cron ogni minuto recupera gli invii rimasti in coda. Il dispatcher elimina le sottoscrizioni con risposta 404/410 e ritenta gli altri errori fino a cinque tentativi.
- Il job push è separato dai job social esistenti e non modifica `santalive-social-publish`.
- I test automatici usano messaggi mock e non inviano notifiche reali.

## Compatibilità

Web Push richiede HTTPS, un Service Worker e il consenso dell'utente. Su iPhone/iPad il sito deve essere aggiunto alla schermata Home e aperto come web app; il supporto dipende dalla versione iOS/iPadOS. Le iscrizioni sono per dispositivo/browser e vanno attivate su ciascun dispositivo.
