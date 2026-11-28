# Architettura preliminare — sponsor e versionamento SANTA Live

**Data ricognizione:** 28 novembre 2026  
**Branch di lavoro:** `docs/sponsor-versioning-architecture-2026-11-28`  
**Ambito:** analisi e preparazione; nessuna modifica runtime, nessun deploy, nessuna operazione su Supabase o Meta.

## 1. Stato attuale: libreria sponsor

### 1.1 Percorso di caricamento

Il flusso attuale è concentrato in `regia.html`:

1. `libraryHtml()` espone il selettore multiplo `data-library="sponsors"`.
2. Il listener globale `document.addEventListener('change', ...)` intercetta i file, filtra quelli con MIME che inizia per `image/` e li elabora in sequenza.
3. Ogni file passa da `resizeSponsorImage()`, che lo decodifica nel browser e produce un PNG tramite canvas, mantenendo la trasparenza.
4. `uploadSharedImage()` carica il PNG nel bucket Supabase Storage `santalbino-media`, nel percorso `libreria-grafica/sponsor/`, con nome univoco e `upsert: false`.
5. L'URL pubblico restituito viene aggiunto a `S.media.library.sponsors`; `commit(true)` salva lo stato attraverso la RPC già usata dalla regia.

### 1.2 Archiviazione e permessi già previsti

Nel file `supabase-setup.sql` è definito il bucket `santalbino-media`:
- lettura pubblica, necessaria perché le immagini devono apparire anche nelle pagine pubbliche e nelle grafiche;
- upload, aggiornamento e cancellazione riservati all'amministratore Sant'Albino;
- limite dichiarato di 8 MB per oggetto;
- MIME consentiti: JPEG, PNG e WebP.

La libreria non ha una tabella sponsor dedicata: i riferimenti URL sono memorizzati nell'oggetto JSON `live_state.state`, nel ramo `media.library.sponsors`. Questa scelta evita una nuova migrazione per la correzione iniziale.

### 1.3 Recupero e uso nelle grafiche

- `sponsorGraphicSources()` legge e filtra i riferimenti presenti nella libreria.
- `resolveSponsorGraphicImage()` prova il logo selezionato e, se non è leggibile o non è compatibile con canvas, prova gli altri loghi disponibili.
- `loadGraphicImage()` applica `crossOrigin = anonymous` agli URL HTTP(S) e ha un timeout.
- `addSponsorToGraphic()` inserisce lo sponsor nei layout evento, fase, formazione, Match Day e convocati.
- La conversione in bianco/rilievo è conservativa: se la trasparenza o il formato non consentono una trasformazione sicura, deve essere mantenuto il logo originale.

La modalità test importa i soli riferimenti della libreria ufficiale nella propria libreria isolata; il caricamento verso l'archivio ufficiale è bloccato in `TEST_MODE`.

## 2. Punti da verificare prima di correggere

L'analisi del sorgente individua alcuni punti da sottoporre a test, ma **non dimostra ancora quale sia la causa concreta del problema segnalato**.

1. **Validazione file prima della conversione:** il selettore accetta `image/*`; verificare SVG, GIF, file corrotti, dimensioni estreme e file che il browser non riesce a decodificare. Il limite Storage di 8 MB si applica al PNG finale caricato, non è un controllo esplicito sul file originale prima dell'elaborazione.
2. **Caricamento multiplo:** i file sono elaborati uno alla volta e ogni URL viene aggiunto con un `commit(true)`. Verificare il comportamento se il secondo o successivo file fallisce: i precedenti possono essere già stati caricati e salvati.
3. **Esito upload vs salvataggio stato:** verificare separatamente il successo di Storage e quello della RPC che persiste la libreria. Un URL caricato ma non salvato nello stato può lasciare un oggetto non referenziato.
4. **Rimozione:** `librarySponsorRemove` elimina attualmente il riferimento dalla libreria e salva lo stato; non elimina l'oggetto Storage. È prudente non introdurre cancellazioni fisiche automatiche finché non è verificato che il file non sia condiviso da altri riferimenti.
5. **URL e caricamento grafico:** verificare HTTP status, MIME effettivo, CORS, decodifica, lettura canvas e fallback al logo successivo.
6. **Test automatici:** aggiungere test specifici del percorso di upload e persistenza sponsor. I guard attuali del progetto non coprono in modo dedicato il ciclo completo di upload multiplo, salvataggio e ricaricamento della libreria.

## 3. Lavoro sponsor proposto per la prossima settimana

Ordine raccomandato:

1. Riprodurre il problema con un set controllato di file rappresentativi, senza usare o modificare la libreria di produzione.
2. Separare e registrare gli esiti delle fasi: validazione, conversione, upload Storage, ottenimento URL, persistenza RPC, rilettura della libreria e rendering.
3. Rendere il caricamento multiplo robusto: stato per singolo file, messaggi di errore leggibili, riepilogo dei successi e dei fallimenti, nessuna perdita silenziosa dei file già completati.
4. Validare tipo, dimensioni e decodifica prima dell'upload; mantenere il PNG trasparente come formato normalizzato se i test ne confermano la compatibilità.
5. Verificare che ogni URL persistito sia effettivamente leggibile e che una libreria ricaricata dopo refresh produca le stesse anteprime.
6. Aggiungere test di regressione per upload riuscito, formato non valido, file troppo grande, errore Storage, errore RPC, caricamento multiplo parziale, rimozione del riferimento e fallback del renderer.

### Criteri di accettazione

- Ogni file selezionato ha un esito esplicito.
- Un errore su un file non cancella né nasconde gli altri upload già completati.
- La libreria mostra solo riferimenti persistiti e ricaricabili.
- Dopo refresh, i loghi restano visibili e utilizzabili.
- Un logo non leggibile non blocca la generazione se esiste un altro sponsor valido.
- Nessuna cancellazione fisica di oggetti Storage senza una verifica dei riferimenti.
- Nessuna modifica a pubblicazioni Meta, dati partita, schema Supabase o segreti per questa correzione, salvo necessità dimostrata e autorizzata separatamente.

## 4. Versionamento visibile nel footer

### Obiettivo concordato

Mostrare nella fascia inferiore della schermata principale una versione/build identificabile, aggiornata a ogni distribuzione, per poter associare rapidamente una segnalazione alla build effettivamente aperta.

Formato proposto:
`SANTA Live · Versione AAAA.MM.GG · build NNN · commit abc1234`

La versione/build deve descrivere il codice realmente distribuito, non la versione del browser o una stringa scritta manualmente in più file.

### Architettura proposta

1. Il workflow `.github/workflows/pages.yml` genera un piccolo artefatto `build-info.js` durante il job di deploy, usando data di build, numero di esecuzione GitHub Actions e SHA breve del commit.
2. La pagina della regia legge questi metadati e aggiorna un elemento dedicato nel footer. In sviluppo locale o in assenza del file deve mostrare un fallback neutro, senza bloccare l'avvio.
3. Il Service Worker deve includere il file dei metadati nella shell e ricevere una chiave cache nuova per ogni deploy. Questo è importante perché `sw.js` attualmente usa una cache statica `v36` e adotta cache-first per le risorse non-navigate.
4. Il deploy Pages rimane l'unico momento in cui vengono generati i metadati di produzione. Le validazioni delle PR non devono pubblicare il sito.
5. La UI deve mostrare almeno versione/build e SHA breve; data e numero run possono restare nello stesso dettaglio per rendere univoca la diagnosi.

Il workflow attuale distribuisce direttamente la root del repository e non ha ancora una fase di generazione dei metadati. L'implementazione dovrà quindi aggiungere un passaggio esplicito prima di `upload-pages-artifact`, senza cambiare il trigger di produzione.

## 5. Confini di sicurezza e rilascio

- Questo documento è preparatorio e non cambia l'applicazione.
- Nessun aggiornamento o deploy a `main` è incluso.
- Nessuna migration, policy, bucket, dato reale o secret Supabase viene modificato.
- Nessun token Meta viene letto o modificato e nessuna pubblicazione viene avviata.
- Le correzioni runtime saranno proposte in una PR separata, con test e revisione prima di qualsiasi merge/deploy.

## 6. PR sponsor già esistente da non duplicare

La PR [#124 — Stabilize archive, sponsor graphics and match-scoped publication](https://github.com/asdsantalbinocalcio1986-lang/santalbino-live/pull/124) è ancora aperta e contiene già modifiche relative al renderer sponsor e ad altri aspetti della partita/archivio. È basata su una revisione precedente di `main` e risulta non mergeable al momento della ricognizione.

Prima del lavoro runtime occorre confrontare il suo contenuto con il `main` corrente, recuperare soltanto le modifiche ancora necessarie e portare i test allo stato verificato. Non va duplicata né unita alla cieca: include anche modifiche non correlate agli sponsor.

---
**Stato:** architettura preliminare preparata; causa concreta del difetto sponsor ancora da riprodurre e confermare.
