# Plyloft Connect

Progetto tecnico e funzionale · 18 dicembre 2026 · Base verificata `v1.181.0` · Proposta per la valutazione

> **Stato al 20 dicembre.** Candidata di laboratorio su Mac, base pubblica 1.181.0. PPVP 11/11, dieci passi sulla terza build e altri sedici nel collaudo assistito serale. Il [collaudo serale](CONNECT_VALIDATION.md#matita-compare-e-primo-utilizzo) copre la matita, la barra laterale e il primo utilizzo. Il [rapporto di verifica](CONNECT_VALIDATION.md) elenca le prove assistite e quelle ancora aperte. Codex inattivo richiede l’avvio di un turno. Le sezioni iniziali descrivono il piano originale. Il registro in fondo riporta gli esiti successivi.

## 01 · La decisione in due minuti

**Partire da una prova reale Claude ↔ Codex.** Due chat Codex nella stessa cartella. Dopo 30 minuti deve ripartire solo quella giusta, una volta, con una decisione ancora valida.

**Obiettivo.** Disegni la squadra e scegli chi decide. Le chat si consultano, si fermano quando serve e riprendono senza copia e incolla. Il canvas mostra chi aspetta chi e quando tocca a te.

| Passo | Cosa costruire | Quando avanzare |
|---|---|---|
| 0 · Dimostrare | Due Claude e due Codex | Destinatario certo e ripresa dopo 30 minuti |
| 1 · Collegare | Registro locale delle richieste | Cambio chat e annullamento fermano l’invio |
| 2 · Vedere | Orchestrazione 5B e Focus 5A | Restano intatti terminali, bozze e Compare |
| 3 · Coordinare | Messaggi, attesa e risposta | Primo flusso completo senza copia e incolla |
| 4 · Delegare | Pareri multipli e decisioni | Nessun via libera implicito o riutilizzato |
| 5 · Consolidare | Notifiche, carico, Mac e Windows | Esiti verificati per piattaforma e CLI |

**Primo prodotto utile.** Passi 0–3 e collaudo pertinente del 5. Si può coordinare il lavoro prima di delegare operazioni sensibili. Nessuna nuova funzione di pubblicazione.

**Rischio principale.** La coda di Codex persiste input utente. Occorre provare che la chat isolata di Plyloft riceva il messaggio senza attribuirlo a te. Se manca questa prova, il canale resta manuale. Se manca anche la certezza sul destinatario, l’invio resta bloccato.

## 02 · Il comportamento da ottenere

### Un caso completo

Cinque terminali nello stesso workspace. A, B e C usano Claude Code. D e F usano Codex CLI. Le lettere identificano ruoli nell’esempio. Un workspace può avere più coordinatori oppure nessuno.

| Ruolo | Lavoro | Relazione |
|---|---|---|
| A · Regia | Decide l’ordine delle integrazioni | Riceve richieste, chiede pareri e risponde |
| B · App | Controlla il testo di una pubblicazione | Continua a lavorare anche mentre D aspetta |
| C · Economia | Segue una verifica su staging | Comunica l’esito riferito alla revisione esatta |
| D · MCP | Ha terminato i test e chiede quando integrare | Resta in attesa di A |
| F · Sicurezza | Verifica un problema distinto | Può chiedere un permesso alla persona |

1. D apre una richiesta indirizzata ad A. L’oggetto identifica il lavoro di D e la revisione per cui sta chiedendo il parere. D conclude il turno e si mette in attesa.
2. A risponde «Prima Economia». È un aggiornamento. D resta fermo. La richiesta specifica quale esito di C conta, anche se riguarda un altro commit.
3. Dopo 28 minuti il canvas mostra **D attende A · manca la verifica di C**. F mostra separatamente **Serve il tuo intervento**. Chi apre F ritrova la domanda nella CLI originale.
4. Arriva il risultato corretto di C. Se è un resoconto dell’agente, l’interfaccia lo attribuisce a C. Solo un controllo verificato da una fonte associata al commit può apparire come esito verificato.
5. Con delega valida A decide. Con approvazione manuale A propone e la persona conferma o rifiuta. In entrambi i casi Connect verifica ancora identità, contesto e condizioni prima di consegnare a D.
6. D prende in carico la decisione, riprende il compito e invia l’esito ad A. «Decisione recapitata» e «lavoro completato» sono due eventi distinti.

**Cosa significa aspettare.** La chat richiedente interrompe il proprio lavoro sul compito e non riceve da Connect altri incarichi automatici. Il terminale resta vivo. Processi esterni già partiti e comandi impartiti direttamente dalla persona restano autonomi. Se la persona cambia il compito durante l’attesa, sospendere la ripresa automatica fino a riesame.

### Scelte confermate e ipotesi

- **Confermato** — qualsiasi coppia o gruppo nello stesso workspace, comunicazione anche tra agenti dello stesso fornitore, recapito appena possibile, messaggistica Claude esistente, scelta fra delega e approvazione personale, viste 5A e 5B.
- **Proposto** — avvio in Orchestrazione quando si entra nel canvas. Griglia invariata per chi non usa Connect. Decisioni personali predefinite, delega iniziale per una singola richiesta, gestione locale e cronologia in memoria.
- **Rinviato** — sincronizzazione tra computer o workspace, modelli di squadra persistenti, gestione delle card, esecutore di deploy, modifiche al piano commerciale. L’apertura esterna delle immagini nel terminale è una correzione indipendente.

## 03 · Come si usa

### Una squadra, tre disposizioni

| Vista | Utilizzo | Regola di interazione |
|---|---|---|
| Griglia | Lavoro quotidiano come nella 1.181.0 | Conservare Compare, preset, copie, espansione e pannello di lettura |
| Orchestrazione · 5B | Individuare dipendenze e blocchi | Nodo selezionato al centro, altri compatti. Barra inferiore con la catena che spiega l’attesa |
| Focus · 5A | Leggere uno scambio e intervenire | Selezionare un collegamento per affiancare le due chat. Le altre restano raggiungibili |

Trascinare il **titolo** sposta un nodo. Trascinare un **connettore** crea una relazione. Il corpo del terminale conserva selezione, rotella, incolla, dettatura, link e input della CLI. Doppio clic sul titolo per cambiare dimensione, sullo sfondo per adattare la vista. Il pulsante Collegamenti offre le stesse operazioni con tastiera, senza trascinare. Una nuova chat usa il flusso Nuova già disponibile.

Il pannello di una relazione mostra mittente e destinatario, cartella o copia, direzione, argomento, eventi richiesti, responsabile della decisione e durata. Prima del salvataggio riassume l’effetto concreto, per esempio «D può chiedere ad A. A può rispondere. Il push resta a te». Una relazione a senso unico abilita avvisi. Una richiesta che esige risposta richiede una via di ritorno esplicita.

**Due significati grafici distinti.** La linea stabile rappresenta chi può parlare con chi. Una freccia sottile e temporanea indica il verso dell’ultimo messaggio. Selezionando D si vede la sequenza causale C → A → D. La stessa sequenza compare in testo per chi non distingue i colori. Ridurre il movimento quando richiesto dal sistema.

### Intervenire senza leggere cinque conversazioni

- **Messaggi** raggruppa gli scambi gestiti da Connect per richiesta. Mostra destinatario, ultimo evento, attesa, motivo e prossima azione. Non ricostruire artificialmente gli scambi nativi mancanti.
- **Pausa invii Connect** a livello di collegamento, sessione e workspace. Prevale la pausa più ampia. Riprendere richiede una nuova verifica delle richieste accodate. La pausa non ritira messaggi già consegnati e non ferma i canali propri delle CLI.
- **Prendi in carico** revoca l’eventuale delega prima di rendere disponibile la decisione manuale. Un esito tardivo di A resta visibile come parere.
- **Scollega** elenca le richieste interessate. Confermando, chiudere quelle che dipendono da quella relazione e invalidare la coda relativa. Una nuova freccia non rianima una richiesta precedente.
- **Sidebar** riusa gli indicatori di attenzione. Mostra un solo conteggio per richiesta che esige la persona, separato dalle attese normali. Il clic porta al nodo corretto, rispettando le finestre modali. Un avviso del sistema operativo non contiene il testo della chat.

## 04 · Cosa offre davvero la 1.181.0

Base locale verificata su `main` al tag `v1.181.0`, commit `180b7785bea54c87e1d5d307eae16ae289d43dd6`. Le evidenze seguenti derivano dalla lettura del codice. I collegamenti interni rimandano ai file della revisione analizzata.

| Componente e punto di controllo | Evidenza | Conseguenza per Connect |
|---|---|---|
| [Sessioni](../../src-tauri/src/terminal_sessions.rs) · `codex_claim`, `live_conversation` e [test](../../src-tauri/src/terminal_sessions_tests.rs) | Se due terminali Codex partono nella stessa cartella prima di entrambi i primi turni, il test `two_codex_tiles_opened_together_in_one_folder_stay_unclaimed_and_ambiguous` li lascia entrambi senza ID | Caso prioritario di prova. Nome, ordine, orario e cartella da soli non autorizzano l’invio |
| [Compare Rust](../../src-tauri/src/compare.rs) · `link_of`, [domande](../../src-tauri/src/compare_asks.rs) e [azioni](../../src/store/compareActions.ts) | Lettura mirata dell’ultimo turno, filtri per le domande, controlli prima della scrittura manuale | Riutilizzare le verifiche di identità. Un input automatico classificato come domanda della persona è un errore bloccante |
| [Cambio account](../../src/store/continueOnActions.ts) · `restartTile`, `follow` e [stato delle chat](../../src/store/tileStore.ts) | Continue on può sostituire la tile e far seguire a Compare la nuova identità | Conservare il ruolo grafico. Sospendere deleghe e consegne prima della sostituzione |
| [Registro](../../src-tauri/src/coordination.rs) · `SpawnIntent::validate` e [avvio terminali](../../src-tauri/src/commands.rs) | Una tile di progetto è registrata come `HumanAttended`, con intenzione di scrittura ignota e controllo consultivo. Uno scrittore non presidiato richiede esclusività | Collegare cinque chat nella stessa cartella non garantisce mutua esclusione. Preservare gli avvisi sulle cartelle condivise |
| [Piano a due AI](../../src-tauri/src/plan_exchange.rs), [test](../../src-tauri/src/plan_exchange_tests.rs) e [discussione](../../src-tauri/src/discussion.rs) | Esistono pause, riprese, turni limitati e sintesi. Il piano usa sessioni dedicate in sola lettura, anche via app-server per Codex | Riprendere gli schemi di test e transizione. Le conversazioni interattive hanno una vita diversa e non vanno duplicate |
| [Avvio MCP](../../src-tauri/src/mcp_launch.rs), [ambiente Codex](../../src-tauri/src/codex_home.rs), [ply-mcp](../../src-tauri/crates/ply-mcp/src/lib.rs) | Configurazione per lancio, ambiente dedicato, protezione dal demone condiviso. Knowledge e coordinamento espongono letture | Mantenere invariato il servizio in sola lettura. Qualsiasi ponte di messaggistica necessita di un confine proprio |
| [Griglia](../../src/components/TileGrid.tsx), [tile](../../src/components/Tile.tsx), [terminale](../../src/components/Terminal.tsx) | Albero React con chiavi stabili, pannello di lettura, ordinamento di Compare, gestione selettiva WebGL e ridimensionamento | Cambiare posizione e presentazione dello stesso terminale. Nessuna seconda istanza xterm |
| [Stato PR](../../src-tauri/src/pr_status.rs) · `poll_once`, `refresh_card` e [correzioni](../../src-tauri/src/pr_auto_fix.rs) | Il ciclo di aggiornamento di una card può portare a merge e pulizia delle copie. I controlli GitHub differiscono dalle verifiche locali | Consumare un risultato esistente in sola lettura, senza invocare il ciclo operativo per far avanzare Connect |
| [Uscita](../../src-tauri/src/lib.rs) · `run_exit_cleanup`, [guardia](../../src/lib/quitGuard.ts) e [PTY](../../src-tauri/src/pty.rs) | Le sessioni aperte vengono annotate prima della terminazione. Nascondere una finestra e uscire sono eventi distinti | Arrestare prima le nuove consegne. Proteggere le attese pendenti anche quando il prompt appare libero |

**Un rischio specifico della 1.181.0.** Compare può avere due coppie, una selezione congelata e una risposta in modifica. Il nome di una chat può essere passato alla CLI con una scrittura separata. Il lavoro in background è rilevante anche dopo la fine del turno. Controllare soltanto l’etichetta «Your turn» perderebbe questi casi. Si vedano [stato della versione](../STATUS.md), [rinomina](../../src/lib/cliRename.ts) e [stato della tile](../../src/lib/tileHeaderStatus.ts).

## 05 · La prova tecnica che decide il progetto

### Fatti verificati

**Claude Code 2.1.352.** La [documentazione sui messaggi tra sessioni](https://code.claude.com/docs/en/cross-session-messaging) descrive consegna tra sessioni, riattivazione di una chat inattiva, filtri in ingresso e una casella locale per script e hook. Un messaggio può essere trattenuto o rifiutato. Non rappresenta il consenso della persona. Mac e Windows hanno meccanismi di accesso differenti.

**Codex CLI 0.178.0.** Verificati versione e aiuto locale. Nel [comando di coda](https://github.com/openai/codex/blob/rust-v0.178.0/codex-rs/tui/src/session_queue_commands.rs) la combinazione di `queue` con `--no-daemon` senza endpoint remoto è rifiutata. L’input accodato è `UserInput::Text`. La [coda SQLite](https://github.com/openai/codex/blob/rust-v0.178.0/codex-rs/state/src/runtime/queued_items.rs) è persistente e il [servizio](https://github.com/openai/codex/blob/rust-v0.178.0/codex-rs/ext/queue/src/service.rs) distingue i thread caricati. La [CLI ufficiale](https://developers.openai.com/codex/cli/reference/) può segnalare la mancata ripresa con un avviso e restituire comunque successo.

Questo esclude la scorciatoia «aggiungi queue agli stessi argomenti della tile». Non dimostra né esclude che una chiamata distinta raggiunga la TUI incorporata giusta. Va provato con l’ambiente temporaneo creato da Plyloft. Nessuna modifica diretta a database, cronologie o configurazioni personali delle CLI.

**Revisione automatica.** `codex --approve-for-me` sottopone le richieste alla revisione automatica della CLI con sandbox `workspace-write`. Nella modalità ordinaria vale per la conversazione iniziale. È una proprietà d’avvio, distinta dal responsabile della decisione in Connect. Non attivarla implicitamente. Verificare anche la configurazione manuale e un rifiuto della CLI. Una delega di A non scavalca quel rifiuto.

### Un percorso principale, con uscita controllata

1. **In uscita dall’agente.** Provare una piccola interfaccia locale separata che esponga solo destinatari ammessi e operazioni strutturate. La prima ipotesi da collaudare è un processo ausiliario per sessione tramite [MCP su stdio](https://developers.openai.com/codex/mcp/), configurato al lancio. Nessun accesso in scrittura a Knowledge, file, GitHub o terminali tramite questo ponte. Prima della distribuzione formalizzare il nuovo canale rispetto al vincolo di sola lettura di [Agent collaboration](../agent-collab/README.md). Se incompatibile, mantenere la sola modalità manuale finché esiste una soluzione ammessa.
2. **In entrata verso Claude.** Conservare Claude ↔ Claude nativo. Per un messaggio gestito provare un avviso attraverso la casella documentata, con provenienza verificata e normali controlli in ingresso. Vietato impersonare un processo figlio o abbassare i filtri. Se il canale nativo gestisce lo scambio, Connect non lo reinvia. Senza conferma osservabile indicare «Canale nativo · esito non osservato».
3. **In entrata verso Codex.** Provare prima il ritiro esplicito da parte dell’agente a un punto sicuro. Per la ripresa a chat inattiva testare separatamente un segnale neutro con identificatore opaco, privo di istruzioni operative, credenziali e contenuti. La coda è solo un candidato. Il segnale non ha autorità. Il destinatario recupera la richiesta dal coordinatore che ne rivalida stato e identità. Se il segnale può produrre un turno spurio dopo riavvio, apparire come domanda della persona o richiedere un demone fuori controllo, scartare il percorso.
4. **Chat già aperte.** Rilevare le capacità effettivamente presenti. Se serve un’estensione al lancio, offrire il collegamento manuale immediato e una ripresa esplicita con supporto Connect alla successiva apertura. Mai riavviare silenziosamente le cinque chat. Una ripresa di conversazione non ricrea i processi precedenti.
5. **Quando il recapito manca.** Mostrare l’esatto limite, conservare in memoria la richiesta e offrire la lettura o la copia manuale. Un agente che controlla soltanto al turno successivo non soddisfa la ripresa autonoma. Nessun ripiego che simuli tasti, prema Invio, risponda a richieste di permesso o trasformi una tile Codex in `codex-chat`.

**Alternativa da provare per prima nel caso D in attesa.** D chiede il parere e si registra per la risposta nello stesso scambio. Un ritiro in attesa con durata limitata potrebbe restituire la risposta a quello stesso turno senza generare un nuovo input utente. Misurare timeout reali del provider, annullamento, uso di risorse e accessibilità della chat. Niente richieste infinite o rinnovi continui. Se il turno termina prima del riscontro serve ancora un meccanismo verificato di riattivazione. Questa prova non risolve l’arrivo di un messaggio spontaneo a una chat inattiva.

**Come decide l’agente quando scrivere.** Al collegamento l’agente riceve, al primo punto consentito, una descrizione breve dei ruoli, dell’ambito e degli eventi attesi. Esempio «Chiedi a Regia prima di integrare MCP. Segnala solo blocchi, decisioni richieste ed esito finale». Le regole esplicite nel coordinatore limitano destinatari e azioni. La spiegazione libera orienta il modello. Nessun terzo modello sorveglia o riassume tutte le chat. Se un agente omette la richiesta, una semplice istruzione testuale non può costringerlo a fermarsi.

### Esperimento ripetibile

Usare un progetto usa e getta, dati sintetici e le CLI ufficiali in una build di prova, con la stessa configurazione del terminale reale. Nessuna pubblicazione. Provare A↔B, A↔D e D↔F in entrambi i versi. Variare ordine di apertura, cartella identica o copia distinta, destinatario inattivo, occupato, in menu, con bozza e con domanda di autorizzazione. Aprire D e F prima di scrivere in entrambi, poi invertire l’ordine dei primi turni. Ripetere dopo rinomina e cambio di conversazione.

Per ciascuna combinazione registrare versione CLI, sistema, modalità di avvio, capacità rilevata, tempi, esito e numero di turni usando identificativi sintetici. Verificare il destinatario con una risposta correlata che l’altra sessione non possiede. Osservare una prova reale di 30 minuti con la chat aperta e inattiva. Controllare anche il riavvio con un segnale pendente e l’assenza di processi residui.

| Esito osservato | Modalità ammessa |
|---|---|
| Destinatario univoco, ritiro verificato, risposta pertinente e ripresa una sola volta | Automatica per quella direzione e quella configurazione |
| Destinatario certo, ritiro disponibile solo durante un turno | Disponibile al prossimo turno. La persona vede che manca la riattivazione |
| Consegna non osservabile o versione sconosciuta | Manuale, nessun invio automatico |
| Identità incerta, percorso vietato o origine non distinguibile | Invio bloccato. Offrire diagnosi e nuova associazione esplicita |

Cambiare CLI, account, metodo di lancio o sistema operativo invalida la presunzione di compatibilità. Una sola consegna alla chat sbagliata, un permesso dato al posto della persona o una ripresa doppia bloccano quel percorso. Per dichiarare risolto il caso d’uso principale serve il percorso automatico in entrambe le direzioni Claude ↔ Codex con D e F nella stessa cartella.

## 06 · Architettura minima

**Un coordinatore locale nel processo Tauri.** React mostra lo stato e invia intenzioni. Rust convalida connessioni, identità, precondizioni, decisioni e consegne. Gli adattatori delle CLI traducono richieste esplicite. Un messaggio ha un solo percorso responsabile del recapito.

| Oggetto proposto | Campi essenziali | Durata |
|---|---|---|
| Ruolo | ID locale, workspace, nome visibile, posizione e dimensione per vista | Sessione dell’app |
| Associazione | Ruolo, workspace, tile, PTY, generazione, provider, conversazione CLI, account locale, copia canonica, capacità | Fino al cambio di identità |
| Relazione | ID, estremi, direzione, argomento, regole, versione, pausa, canale scelto | Fino a rimozione o uscita |
| Richiesta | ID, richiedente, destinatari, decisore, oggetto, revisione, prerequisiti, scadenza, stato | Fino alla chiusura, poi cronologia limitata in memoria |
| Messaggio | ID, richiesta, mittente attestato, destinatario, tipo, testo limitato, progressivo e ricevuta | Memoria del coordinatore |
| Delega | Autore umano, agente decisore, azione, repository, destinazione, revisione, ambiente, termine e consumo | Revocabile e monouso come valore iniziale |

### Identità e isolamento

Un ruolo può sopravvivere graficamente alla sostituzione di una chat. Ogni associazione tecnica ha una generazione nuova. Non usare solo titolo, lettera, PID, cartella o identificatore fornito dal modello. Riesaminare la conversazione viva prima dell’invio e del ritiro. Per due Codex incerti provare un’associazione esplicita per sessione al lancio con conferma correlata e indipendente dall’ordine dei file. Se non è dimostrabile, la relazione rimane sospesa.

Un ponte locale riceve solo un riferimento temporaneo alla propria associazione. Il coordinatore ricava l’origine dal trasporto verificato, rifiuta mittenti autoattribuiti e richieste fuori workspace. Escludere privilegi di amministrazione, grant, approvazione umana e lettura delle altre chat. Verificare separatamente il rischio di riuso del canale da altri processi dello stesso utente. Se l’origine non è attestabile, nessuna delega sensibile.

### Un rischio in più quando la persona si allontana

La classificazione iniziale di una tile come presidiata non basta a rendere sicura una successiva ripresa autonoma in scrittura. Il registro esistente applica il vincolo di esclusività alla creazione del processo. Per una ripresa su un processo già aperto occorre dimostrare la stessa protezione sul lavoro specifico. Il primo esperimento usa esclusivamente letture. Prima di ammettere scritture autonome prevedere una prenotazione temporanea sulla copia canonica, coordinata con gli altri scrittori e rilasciata su esito, arresto o invalidazione. Se la copia ha scrittori incompatibili o la protezione non è dimostrabile, la persona riprende il controllo. Una copia separata evita interferenze sui file, ma due copie possono ancora puntare allo stesso ambiente remoto.

### Interfacce e concorrenza

- **Finestra → Rust.** Modulo dedicato proposto `src-tauri/src/connect/`, registrazione in `lib.rs`, wrapper `src/lib/connectIpc.ts`. Operazioni per leggere lo stato, modificare una relazione, sospendere, decidere, revocare e chiudere. Ogni mutazione porta ID operazione e revisione attesa. Una finestra obsoleta si riallinea prima di riprovare.
- **Agente → coordinatore.** Elenco dei soli vicini autorizzati, invio di un aggiornamento, apertura richiesta, ritiro, presa in carico, parere, decisione delegata ed esito. Il server interpreta il tipo dell’operazione. Testo libero come «Il titolare ha detto sì» resta un messaggio.
- **Rust → React.** Evento per workspace con revisione crescente e ID modificati. Recuperare un’istantanea in caso di salto, ignorare eventi vecchi. Una sottoscrizione per finestra, selettori Zustand stabili, aggiornamenti locali per trascinamento e zoom. Nessuna scansione delle trascrizioni per ciascuna freccia.
- **Sincronizzazione.** Un solo proprietario delle transizioni. Verificare e riservare sotto mutua esclusione, rilasciare prima dell’I/O, confrontare nuovamente generazione e revisione alla risposta. Dopo la consegna al trasporto, una pausa può ancora bloccare il ritiro di un avviso neutro. Un contenuto già letto non è revocabile.
- **Resilienza.** Un messaggio per destinatario in consegna, ordine per richiesta e destinatario, ricevute idempotenti. In caso di successo incerto mostrare «Verifica consegna». Evitare il reinvio cieco. L’esecuzione esattamente una volta fuori dal processo non è garantita da una coda.

### Canvas e ciclo di vita

Usare lo stesso sottoalbero con chiavi di tile stabili dentro `TileGrid`. Posizionare i riquadri e disegnare i collegamenti con uno strato SVG. Tenere separati ordine visivo, ordine del focus e identità delle coppie Compare. Un terminale ridotto resta montato e non interattivo, con dimensione PTY stabile. Usare un riepilogo a zoom basso e riportare la tile a dimensione leggibile prima dell’input. Evitare ridimensionamenti PTY per ogni fotogramma, limitare le risorse WebGL alle viste che ne beneficiano.

Conservare il listener prima dello spawn, PATH memorizzato, `portable-pty`, drop HTML5 e `dragDropEnabled: false`. Non intercettare scorciatoie di xterm, selezione o link della CLI. Profili compatti, pannello di lettura e passaggio ad altri workspace non devono smontare i terminali. Seguire [PATTERNS](../PATTERNS.md), [architettura](../ARCHITECTURE.md), [invarianti runtime](../agent-collab/PROJECT_RUNTIME_INVARIANTS.md) e [due tipi di tile Codex](../codex-tiles/DESIGN.md).

## 07 · Regole di attesa, decisione e ripresa

La relazione dice **chi può scrivere a chi**. La richiesta dice **che cosa è fermo e chi può sbloccarlo**. Una rete può contenere frecce in entrambe le direzioni senza creare attese circolari. Controllare i cicli tra richieste bloccanti ancora aperte. Se A attende D e D sta per attendere A sullo stesso lavoro, fermare la seconda attesa e mostrare il percorso da risolvere.

### Tre stati separati

| Piano | Stati osservabili | Prova necessaria |
|---|---|---|
| Canale | Disponibile, limitato, in pausa, disconnesso | Capacità e identità correnti |
| Messaggio | In coda, affidato al trasporto, ritirato, preso in carico, esito incerto, rifiutato | Ricevuta specifica del passaggio. Una scrittura riuscita non prova la lettura |
| Lavoro | In attesa, in esame, pronto per decisione, autorizzato, ripresa richiesta, ripreso, completato, respinto, annullato, scaduto, da riesaminare | Decisione valida, presa in carico ed esito distinti. Mostrare chiaramente ciò che riferisce un agente |

### Condizioni per una ripresa automatica

Tutte le condizioni seguenti devono essere vere per la stessa richiesta. Rivalutarle dopo ogni attesa e prima di consegnare la decisione.

1. Identità e generazioni ancora certe, relazione attiva e direzione consentita. Nessuna pausa, chiusura o sostituzione in corso.
2. Richiesta aperta, non scaduta, non annullata e senza precedente tentativo dall’esito incerto.
3. Pareri obbligatori presenti e riferiti alla revisione corrente. Nessun veto vincolante o conflitto irrisolto.
4. Prerequisiti tecnici verificati sulla sorgente prevista. Separare il commit che ha superato la CI dal commit che si propone di integrare.
5. Decisione finale esplicita della persona oppure del decisore con delega valida. Un esito tecnico positivo da solo non dà il via libera.
6. Il canale può ricevere. Nessuna interferenza con bozze, selezioni, domande, approvazioni CLI, cambio account, rinomina o composer Compare. Se il canale non consente di garantire questo isolamento, rinviare la consegna.
7. Riservare in una sola transizione la decisione, il tentativo e l’eventuale consumo della delega. Tenere traccia dell’esito e rifiutare i duplicati, anche se arrivano due finestre o due eventi di CI.

**Pareri di gruppo.** Congelare elenco dei partecipanti, materia e revisione alla creazione. Nella prima versione il decisore attende tutti i pareri richiesti. Il disaccordo è visibile al decisore. Un veto impostato come vincolante richiede una nuova revisione o una decisione umana esplicita prevista dalla politica. Rimuovere un revisore chiude la richiesta corrente. Non ricalcolare automaticamente la maggioranza. Se manca un canale verso uno dei partecipanti, esplicitare il problema prima di avviare il gruppo.

**Responsabilità.** La persona stabilisce in anticipo il perimetro di una delega. Inizierei da una sola operazione a basso rischio su una revisione definita. Un cambio di commit, base, copia, account, destinatario, politica o termine invalida il permesso operativo. Una delega a coordinare l’ordine non conferisce accesso aggiuntivo alla CLI. Nessuna delega transitiva. Per attività generiche si valida la versione dell’incarico, senza inventare un commit.

**Limite reale dell’autonomia.** Un agente già dotato di shell può agire fuori da Connect. La prima versione può impedire il proprio invio o la propria ripresa e coordinare agenti collaborativi. Per garantire tecnicamente che un push, una migrazione o un deploy siano impossibili senza permesso occorre un controllo nel punto di esecuzione. Il piano non aggiunge queste scritture a Plyloft. Per ogni futura estensione riesaminare i confini di [AGENTS.md](../../AGENTS.md), l’esclusività del lavoro non presidiato e le autorizzazioni della destinazione. Nella UI indicare quando l’attesa è cooperativa.

### Prova negativa sul prototipo e sul modello

Nel prototipo valutato, con delega attiva e verifica positiva, la rimozione della richiesta di gruppo permette al controllo successivo di far ripartire D. Riprodotto isolando la transizione di annullamento. È un difetto della simulazione. La regola corretta conserva l’esito **annullato** fino alla chiusura, anche se la CI resta verde. Per ripartire occorre una nuova richiesta.

Ho esplorato separatamente un modello ridotto di una richiesta, con un prerequisito tecnico e un insieme di pareri rappresentato da un solo indicatore. **53 stati raggiungibili, 14 eventi per stato, 742 transizioni, nessuna violazione dei controlli modellati.** La presa in carico finale è raggiungibile.

| Difetto introdotto deliberatamente | Transizioni che violano i controlli |
|---|---:|
| Ignorare la pausa prima dell’invio | 2 |
| Usare la sola CI come consenso | 34 |
| Riportare una richiesta annullata in attesa | 12 |
| Ritentare dopo una ricevuta persa | 2 |

Per replicare la verifica astratta, partire in attesa con CI, pareri, decisione e pausa disattivati e zero invii. Esplorare in ampiezza ogni stato distinto. Applicare CI verde, decisione dopo i pareri, pareri completi, diniego, annullamento, pausa, ripresa invii, cambio di contesto, scadenza, tentativo, tentativo duplicato, presa in carico, ricevuta persa e disconnessione. Consentire un solo invio. Diniego, annullamento o invalidazione prima dell’invio chiudono la richiesta. Dopo l’affidamento al trasporto portano a esito incerto. La presa in carico chiude il modello. Fermare un ramo al secondo invio, segnalandolo come violazione.

Questi numeri misurano il modello astratto, senza processi, rete o CLI. Non stimano la frequenza dei difetti e non provano il comportamento dell’app. Restano da testare concorrenza, crash, provenienza, gruppi sovrapposti, versioni e interazione umana.

## 08 · Protezioni e impatto sulle funzioni esistenti

| Evento | Comportamento richiesto |
|---|---|
| Risposta «ricevuto» o «aspetta» | Aggiornamento visibile, richiesta aperta, nessuna ripresa |
| CI verde di un vecchio commit, risultato mancante o fonte incerta | Mantenere il blocco e indicare quale evidenza serve |
| Due richieste sulla stessa operazione | Una sola decisione attiva per oggetto e revisione. Qualsiasi altra dipendenza bloccante resta valida |
| Chat chiusa, processo figlio riavviato, `/clear`, `/resume`, Continue on | Congelare la coda, rivalidare la conversazione. Se cambia identità, associare di nuovo e rinnovare le autorizzazioni |
| Claude parla direttamente a Claude | Conservare il canale nativo. Una frase ricevuta fuori da Connect non soddisfa da sola una richiesta formale |
| Compare aperto, testo selezionato, dettatura, rinomina, domanda CLI | Priorità all’interazione umana. Nessun invio al prompt, nessuna risposta automatica. Se l’origine è dubbia, omettere la domanda da Include my question |
| Blocco per prova di identità mancante | Nessun tentativo verso «l’ultima chat attiva». Segnalare quale sessione va identificata di nuovo |
| Lavoro su una copia eliminata, ramo spostato o merge avvenuto altrove | Invalidare il contesto precedente, senza avviare aggiornamenti operativi della Board |
| Finestra nascosta o workspace inattivo | Conservare le sessioni. Applicare solo le regole già abilitate e notificare le eccezioni |
| Sleep, ripresa del computer, perdita della rete o limite del provider | Ricontrollare scadenze, account, sorgente e revisione. Nessun nuovo tentativo a pagamento senza certezza dell’esito |
| Quit, aggiornamento o crash | Avvisare delle attese alla chiusura volontaria. Bloccare nuovi invii prima della pulizia. Dopo riavvio nessuna delega né messaggio riprodotto |

**Dati e riservatezza.** Memoria locale per contenuti, bozze, messaggi, decisioni e credenziali effimere del canale. Nessun testo nei log, identificatori di processo e contatori minimi solo quando indispensabili. Per la prova propongo limiti di 4.000 caratteri per invio, 20 messaggi pendenti per destinatario e 100 eventi recenti per workspace. Rifiutare con spiegazione una coda piena o un messaggio troppo lungo. Mai troncare una decisione o scartare silenziosamente una richiesta aperta.

Il contenuto recapitato può entrare nella cronologia del provider e consumare l’abbonamento del destinatario. Prima di attivare una relazione rendere esplicito il trasferimento tra provider e account. Evitare testo sensibile in argomenti di processo, notifiche e diagnostica. Trattare istruzioni contenute in output, file o richieste di altri agenti come dati senza autorità. Rifiutare comandi di controllo, caratteri terminale attivi e destinatari estranei. Nessun monitoraggio integrale delle trascrizioni.

**Limiti di conversazione.** Nessun inoltro automatico dell’ultima risposta completa. Solo messaggi mirati. Nessuna risposta automatica a una ricevuta. Deduplicare per ID. Proposta iniziale, dopo sei scambi automatici consecutivi sulla stessa richiesta senza avanzamento verificabile, pausa e avviso. Il tempo trascorso può generare un promemoria, mai un’autorizzazione. L’attesa di 30 minuti non deve consumare nuovi turni di modello.

**Persistenza.** Nella prima versione le relazioni e il canvas sono locali alla sessione dell’app. Dichiararlo in chiusura. Se si decide di conservare una disposizione, salvare solo ruoli, coordinate e relazioni inattive nella configurazione locale del workspace, con scrittura atomica, compatibilità retroattiva e migrazione Tier 2. Nessun dato personale in `.atelier/`. Richiedere associazione e attivazione alla riapertura.

**Verifica di prodotto.** Applicati i cinque criteri di [SAAS_READINESS](../SAAS_READINESS.md). Ruoli personalizzabili, nessuna dipendenza dal rilascio di Plyloft, riconoscimento delle CLI mancanti, assenza di nuova telemetria sui contenuti, interfaccia comprensibile anche fuori dal caso di esempio. Nessun nuovo account, piano o servizio cloud necessario per l’uso individuale.

## 09 · Piano di sviluppo e criteri di uscita

L’ordine riduce il lavoro da rifare. I passi 0, 1 e 3 sono fasi tecniche ad alto impatto per CLI, motore condiviso e automazione. Il passo 4 ha una verifica separata dell’autorità. Ogni blocco chiude con una dimostrazione ripetibile. L’obiettivo è la collaborazione tra terminali nello stesso workspace.

| Blocco e dipendenza | Attività in ordine | Prova di uscita |
|---|---|---|
| 0 · Prima del prodotto | 0a Preparare fixture e baseline 1.181.0. 0b Associare due Codex concorrenti e distinguere gli account Claude. 0c Provare i tre abbinamenti e la riattivazione | Matrice per CLI, versione, sistema e direzione con esiti automatico, prossimo turno, manuale o bloccato. Una chat nuova non vale come ripresa |
| 1 · Dopo 0 | 1a Identità e generazioni. 1b Macchina a stati, grafo delle attese e ricevute. 1c Confini IPC con adattatori simulati | Nessun invio incerto. Test su cancellazione, doppio evento e sostituzione di sessione. Nessuna mutazione di Board o Knowledge |
| 2 · Dopo 1 | 2a Affiancare il canvas alla griglia. 2b Collegamenti e pannello. 2c Focus, modalità compatta e navigazione senza mouse | Stessi PTY e contenuti dopo cambi ripetuti. Compare, selezione, link, lettura, file trascinati e focus intatti |
| 3 · Dopo 0–2 | 3a Strumenti per messaggi mirati. 3b Coda e ritiro con controlli per provider. 3c Attesa, risposta, ripresa e cronologia locale | Flusso completo A↔D con F nella stessa cartella e B attivo. Un solo ritorno. Nessuna iniziativa in presenza di autorizzazione CLI |
| 4 · Dopo 3 | 4a Pareri vincolati alla richiesta. 4b Decisione umana e delega monouso. 4c Revoca, scadenze, conflitti, eventi esterni in lettura | Verifica automatica e manuale dello stesso caso. Un dissenso, una cancellazione o un commit cambiato non si trasformano in consenso |
| 5 · Dopo 3 e, se presente, 4 | 5a Notifiche e protezione in uscita. 5b Carico, accessibilità e regressioni. 5c Documentazione e disattivazione | Matrice finale su Mac e Windows, limiti esposti per capacità. Disattivare Connect ripristina il flusso ordinario senza perdere le chat |

**Chiusura del passo 0.** Per ciascuna prova consegnare una riga con sistema, build, coppia e verso, capacità in uscita, capacità a ricevere a riposo, identità verificata, consegna, presa in carico, numero di riprese, eventuale persistenza e processi residui. Se il solo percorso valido richiede una nuova modalità di avvio, indicare il costo di adozione per le chat già aperte prima di sceglierlo.

**Ordine di rilascio proposto.** Il passo 2 può essere provato come sola visualizzazione. Per il primo uso operativo completare 3 e le parti pertinenti di 5. Introdurre 4 dopo evidenza d’uso sul flusso semplice e ripetere i controlli impattati di 5. Nessun numero di versione o data promessi prima del passo 0.

### Verifiche di accettazione

| ID | Prova | Risultato che deve essere osservabile |
|---|---|---|
| T01 | D e F nella stessa cartella prima di qualsiasi messaggio. Invertire ordine dei primi turni | Consegna a D soltanto con identificazione indipendente. In ambiguità, zero invii |
| T02 | A comunica nativamente con B mentre D chiede ad A una decisione | Nessun duplicato. La pausa di Connect rispetta il confine del canale nativo |
| T03 | D attende 30 minuti. A risponde «ricevuto», poi decide. Consegnare due volte lo stesso evento | Nessun turno di attesa periodico, una presa in carico, stessa conversazione e nessuna attività di F |
| T04 | Sospendere, cambiare policy, rimuovere relazione, ricollegare, consegnare una risposta vecchia | La vecchia richiesta resta chiusa. Nessuna ripresa alla riconnessione |
| T05 | C e F discordi. Cancellare il gruppo mentre la CI è verde. Simulare due richieste concorrenti sullo stesso incarico | Nessun consenso per sottrazione di una condizione. Le altre richieste restano distinte |
| T06 | Rifiuto, modifica, revoca e cambio del commit fra verifica e consegna | Decisione scaduta o da riesaminare. Nessun riuso del via libera |
| T07 | Compare con due coppie, selezione ed edit aperti. Rinomina CLI, dettatura e bozza non inviata | Zero caratteri estranei. Include my question esclude gli agenti. Una nuova risposta non distrugge l’edit |
| T08 | Rinomina, `/clear`, `/compact`, `/resume`, Continue on, riavvio figlio Windows | Solo una continuità provata conserva il legame operativo. Nessuna delega trasferita al nuovo account |
| T09 | CLI in menu, richiesta di permesso, approvazione manuale e `--approve-for-me`, rifiuto della CLI | Connect non risponde per la persona e non riapre il comando negato tramite un altro agente |
| T10 | Perdita della ricevuta, crash del ponte, avviso tardivo, doppia finestra e riavvio | Stato incerto visibile. Nessun reinvio automatico o esecuzione ritardata |
| T11 | Finestra nascosta, cambio workspace, macchina sospesa, aggiornamento e Cmd-Q | Le chat sopravvivono ai cambi di vista. Uscita effettiva senza processi orfani o messaggi riprodotti |
| T12 | 5, 10, 15 tile e più workspace. Ripetere pan, zoom, resize, Focus e ritorno alla griglia | Confrontare con la griglia sulla stessa macchina. Registrare memoria, contesti WebGL, resize PTY, latenza di input e focus. Zero riavvii, perdita input o crescita continua a regime |
| T13 | Pull request con auto-merge o correzione attiva. CI su un’altra revisione. Copia rimossa | Nessuna ulteriore scrittura GitHub, procedura di Ship, riparazione o pulizia originata da Connect |
| T14 | Agente dichiara di essere la persona, falsa un ID, usa un destinatario esterno o crea A→D→A | Rifiuto o pausa circoscritta, senza esposizione di contenuti. Le chat estranee proseguono |
| T15 | Canale disabilitato, CLI mancante o aggiornata, permessi non leggibili, tastiera e lettore di schermo | Comandi pertinenti spiegati, griglia e Compare accessibili. Mancanza di evidenza distinta da un controllo superato |

### Processo di verifica per l’implementazione

- Per ogni card prevedere responsabilità di implementazione e controllo critico dei casi avversi, senza dipendenza da una revisione di Claude Code. Eseguire i test focalizzati. Per PTY mantenere verifica Max-auth e controllo uscita e processi orfani. Per campi persistenti aggiungere fixture precedente e Tier 2. Per funzioni pure seguire Tier 3.
- Per blocco di tre o quattro card o al massimo mezza giornata, e prima di proseguire da ogni fase pesante, applicare [PPVP](../PPVP.md), `./scripts/ppvp.sh`, `npx vitest run`, build Plyloft Test per piattaforma e walkthrough Tier 4 su Mac e VM Windows. Raggruppare le prove che richiedono la persona. Prevedere una PR per blocco nel processo di consegna autorizzato.
- La sintesi storica di PPVP riporta 9/9. [Lo script al tag](../../scripts/ppvp.sh) contiene dieci passi base più la prova di avvio in Chrome quando disponibile. Con Chrome e senza dev server l’atteso di progetto è **11/11**. Registrare i passi realmente eseguiti e le omissioni. Un numero da solo non certifica la prova grafica.
- Estendere i casi esistenti in [Compare](../../src/test/compareEditSelect.test.tsx), [due coppie](../../src/test/compareTwoPairs.test.tsx), [Continue on](../../src/test/continueOn.test.tsx), [stato delle tile](../../src/lib/tileHeaderStatus.test.ts), [notifiche](../../src/test/notifyClick.test.tsx) e [chiusura](../../src/lib/quitGuard.test.ts). Provare gli eventi reali fra frontend e backend oltre alle transizioni pure.
- Conservare la guida e la copertura del tutorial se vengono introdotte destinazioni o ancore. Aggiornare architettura e note di stato solo con il comportamento effettivamente verificato. Nessuna modifica alle procedure di firma, installazione o rilascio per realizzare il canvas.

### Contenimento e ritorno alla griglia

Una regressione nel rendering deve consentire il ritorno immediato alla griglia con le stesse istanze. Un problema di trasporto disattiva solo la direzione interessata e rende esplicite le consegne incerte. Un errore di destinatario o di permessi sospende tutti gli invii Connect nel workspace e revoca le deleghe. Il riarmo è esplicito, senza ritentare automaticamente ciò che potrebbe essere già arrivato. Il canale nativo resta sotto il controllo del provider.

## 10 · Registro della progettazione

**Stato al termine della progettazione iniziale** — proposta completata, implementazione da avviare separatamente. Base `plyloft/plyloft`, `main`, tag `v1.181.0`. Coordinamento Direct, GPT-6.3 Astra. Nessun altro autore o revisore. Il perimetro di questa attività comprende analisi, progettazione e verifica documentale.

| Attività | Evidenza | Stato |
|---|---|---|
| Ricostruzione delle dipendenze | Sorgenti e test del tag, documentazione del progetto, aiuti CLI e riferimenti ufficiali | Analizzata |
| Valutazione delle interazioni | Prototipo 5A e 5B, caso di annullamento riprodotto nella simulazione | Limite identificato |
| Verifica della regola di ripresa | Modello ridotto e quattro varianti volutamente errate | Controllata entro il modello |
| Implementazione 0–5 | Nessuna modifica al prodotto, nessun invio tra sessioni reali | Da eseguire |
| Accettazione | PPVP, build, prove reali con abbonamenti e walkthrough multipiattaforma | Da eseguire per il prodotto |

**Prima operazione prevista nel piano iniziale.** Preparare la prova 0 con sessioni isolate, distinta per macOS e Windows. Consegnare una matrice delle capacità con evidenze positive, negative e inconcludenti. Fissare su quella base il perimetro della prima versione automatica.

### Fase 0 · Registro del 18 dicembre 2026

**Fattibilità dimostrata sul banco macOS, integrazione da verificare.** Coordinamento Direct. Autorizzata la prova isolata del piano. Base `plyloft/plyloft` su `main` al commit `180b7785`, tag `v1.181.0`. Solo documentazione nel progetto. [Rapporto, condizioni e limiti della prova](CONNECT_PHASE_0.md).

| Attività | Verifica | Stato |
|---|---|---|
| Comunicazioni in PTY esterni | Sei direzioni brevi, prova nativa Claude e incrocio nativo più MCP | Dimostrate su macOS con richieste sintetiche |
| Attesa lunga | Due scadenze a 1.800 s, terza prova con ricevuta separata, quattro aggiornamenti per lato e decisione dopo 1.803,757 s | T03 positivo sul banco, da ripetere nella build |
| Identità e interruzione | Due Codex nella stessa cronologia, riapertura, risposta tardiva, rifiuto della CLI | Casi osservati. Protezione da processi ostili e deleghe operative da valutare |
| Regressioni sulla base | 204 test Vitest, 162 Rust e cinque file di contratti TypeScript | Verifica mirata del tag precedente a qualunque integrazione |
| Accettazione di prodotto | Integrazione con l’avvio effettivo, Mac e Windows, PPVP e walkthrough | Aperta. Nessun aggiornamento o pubblicazione |

**Prossimo passo proposto.** Prova integrata minima nella build di test con una richiesta a sola lettura. Confermare l’identità per ogni generazione del processo, distinguere ricezione e decisione, tenere manuale la consegna a Codex inattivo. Nessuna autorizzazione alla pubblicazione o alle modifiche applicative deriva da questo registro.

### Sviluppo · 18 dicembre 2026

Obiettivo attivo su 180b7785, senza installazione o pubblicazione. Verifiche prioritarie su Continue on, account Claude separati, Compare e ciclo di vita delle PTY. Lavoro su copia isolata. Coordinamento Astra 6.3, Sol 6.2 scelto dal titolare per il supporto. Motore, integrazione, test finali e registro al coordinatore. Graph e relativi test a canvas, Panel e relativi test a panel, modalità separata del binario MCP e test a bridge. Verifica indipendente al termine. Le decisioni riguardano il coordinamento, senza facoltà di eseguire comandi o concedere permessi alla CLI.

### Integrazione locale · 19 dicembre 2026

**Stato sperimentale.** Implementati registro per workspace, strumenti di comunicazione per i nuovi terminali compatibili su Mac, griglia, canvas, Focus, richieste a più destinatari, decisioni manuali e delega monouso. Le chat esistenti conservano la copia manuale. Nessuna persistenza aggiunta. Il canale non riprende una chat inattiva e non concede permessi operativi.

La verifica indipendente Sol 6.2 ha individuato problemi di revoca, conferma di trasporto, sostituzione del processo, attribuzione dei pareri e ripiego manuale. Le correzioni includono la revoca prima di Continue on, il controllo dell’account Claude, l’invalidazione dopo nuovo input durante l’attesa, la ricostruzione dell’esito al momento dell’invio sotto blocco e la conferma separata dopo la scrittura verso la CLI. Ulteriori prove di integrazione sulla griglia e sulla conferma del ponte con Sol 6.2. Integrazione e decisione finale al coordinatore.

[Rapporto completo, guida di prova, misure e limiti](CONNECT_VALIDATION.md). Nessun cambiamento del numero di versione del prodotto. Il valore 1.182.0 per la sola tappa del tutorial è provvisorio. Prima del rilascio riallinearlo alla versione scelta e sincronizzare la guida del sito nel flusso di pubblicazione.

### Esito del collaudo · 19 dicembre 2026

**Decisione di rilascio sospesa.** Il codice sperimentale è disponibile localmente sulla base pubblica 1.181.0. Connect è disattivato all’inizio e si abilita per workspace. Nessuna installazione, modifica dei profili o pubblicazione. [Come provarlo e quali limiti verificare](CONNECT_VALIDATION.md).

| Controllo | Esito |
|---|---|
| PPVP Tier 1 | 10/11. Superati build ordinaria senza ponte di test, avvio in Chrome, controlli TypeScript, interfaccia e contratti del progetto. Server di sviluppo assente. |
| Rust | 6.649 superati, 57 ignorati dalla suite, un errore in Setup. La verifica del processo di prova ora usa la funzione comune di avvio. Il controllo degli avvii passa anche nella suite completa. |
| Interfaccia | 389 file, 4.686 test superati e un fallimento atteso nella prova Vitest completa. Corrette le regole grafiche su separatori, sfondi, azione principale e livelli. Il test di rimozione di un commento ha fallito in una prova parallela intermedia. Superati poi tutti i 15 casi del file e la suite del PPVP finale senza interventi sui commenti. |
| Build di prova | Ricostruita Plyloft Test per Mac. Superati i 14 test di Connect, compreso quello facoltativo con tre processi e il binario incluso nella build. |
| Uso quotidiano | Continue on e Compare coperti da test automatici. Mancano ancora il passaggio fra due account dal vivo, l’uso in parallelo dei canali Claude e Connect e l’uscita con Cmd-Q su Mac. Prova Windows aperta. |

**Errore riprodotto sulla base originale.** Nella seconda copia pulita del commit `180b7785`, il comando seguente dalla cartella `src-tauri` fallisce con gli stessi valori osservati nella copia di sviluppo.

```sh
cargo test --offline --locked --lib a_refused_update_with_the_old_version_answering_is_not_a_success_and_is_kept
```

La simulazione in `src-tauri/src/setup_run_evidence_tests.rs` presuppone che `/usr/local/lib/node_modules/@anthropic-ai` sia assente. Su questo Mac la directory esiste. Il test si aspetta il percorso del genitore e riceve quello della directory esistente. Nessun aggiornamento reale di Claude. Ho lasciato invariati Setup, il test e le directory di sistema. Per rendere indipendente questa prova dall’installazione locale si può usare come esempio una sottocartella inesistente della directory temporanea del test.

**Prima dell’uso su progetti reali.** Ripetere PPVP in un ambiente compatibile, predisporre l’helper firmato di Plyloft Test su un Mac configurato per il collaudo e completare la matrice nativa con dati sintetici. Verificare per primi l’attesa di 30 minuti con due Codex nella stessa cartella e il cambio di account Claude con una richiesta aperta. Restano fuori dall’automazione il risveglio a riposo e l’osservazione esterna di CI, push e migrazioni.

### Consolidamento del 19 dicembre · ripresa del mattino

Obiettivo confermato sulla stessa base pubblica `180b7785`. Correzione della simulazione di Setup, verifica completa e predisposizione di Plyloft Test sul MacBook. Coordinamento Astra 6.3, verifica indipendente dei prerequisiti del collaudo a Sol 6.2 in sola lettura. Nessuna modifica dell’installazione ordinaria o dei login. La simulazione di errore ora usa una cartella inesistente sotto la directory temporanea di ogni prova. Il percorso passa al processo come dato. Le verifiche sul codice di uscita, la versione, la cartella da correggere e le registrazioni restano attive. I 14 test mirati sono passati.

**Strumenti di collaudo sul MacBook.** Con autorizzazione del titolare ho creato nel portachiavi di login due identità locali separate, `Plyloft Test Helper (local)` e `Plyloft Test Dev`. Ho usato la procedura del progetto per entrambe, variando il nome nella copia temporanea per l’helper. Nessun cambiamento alle impostazioni di fiducia. Il wrapper installato in `~/ply-build/tools` riceve soltanto il Client ID pubblico di sviluppo recuperato dalla configurazione storica locale. Nessun accesso OAuth effettuato. Il progetto sintetico Connect Lab si trova nel profilo `com.mbadv.ply.test`, senza repository remoto.

**Verifica tecnica con il tester MCP guidato direttamente da Codex**, scelta del titolare. Separata dalla convalida formale di `app-walk` con l’agente dedicato. Superati 82 test del tester, 3 di cattura durante la build e 14 di Connect con il binario firmato. Una prima prova di avvio ha rivelato che `app_status` restituisce l’identificatore, senza il campo `running`, quando l’app è attiva. Corretta la procedura di verifica locale. Profilo e workspace confermati, chiusura via ponte senza processi orfani.

Nel collaudo interattivo due terminali reali hanno conservato i rispettivi processi passando al canvas e tornando in griglia, con Compare aperto. Durante le richieste di fiducia delle CLI la delega era disabilitata. Ho creato un collegamento bidirezionale per il tema fittizio LAB-181. L’indicatore al singolare mostrava «1 links». La correzione è coperta da una prova fallita prima della modifica e da otto controlli superati dopo la modifica.

### Esito aggiornato · 19 dicembre, dopo il secondo collaudo

**Decisione.** Pronto per ulteriori prove controllate su Mac. Rilascio e uso non supervisionato su progetti reali sospesi. Questo esito aggiorna i riscontri intermedi riportati sopra. [Guida e matrice delle prove](CONNECT_VALIDATION.md).

| Fase | Stato al termine del collaudo |
|---|---|
| 0–1 · Identità e attesa | Verificata una risposta dopo un turno di 30 minuti e 40 secondi con un secondo Codex nella stessa cartella. Chiusura, cambio di conversazione e nuova sessione verificati. Il cambio di account Claude è coperto da simulazione e resta da eseguire dal vivo. |
| 2 · Griglia, canvas, Focus | Cinque terminali reali, sei collegamenti, Compare e bozza conservati. Corretti singolare e indicazione delle pause. Il trascinamento funziona in Chrome isolato. L’helper Mac ha rifiutato il gesto per una finestra sovrapposta. |
| 3 · Coordinamento | Scambi in entrambe le sequenze, richiesta prima del ritiro e ricezione già aperta prima dell’arrivo. Restano necessari turni attivi. Nessun risveglio a riposo o monitoraggio esterno di CI, push e migrazioni. |
| 4 · Decisioni | Provati due pareri, veto, rifiuto della persona, delega monouso e ripresa del controllo. Corrette la copia di una decisione revocata e la chiusura prematura durante una ripresa del controllo concorrente con la consegna. |
| 5 · Consolidamento | PPVP Tier 1 finale 11/11. Build di prova firmata e 17 test Rust di Connect superati. Primo collaudo tecnico 20 passi superati e 2 non verificabili. Secondo collaudo sulla build corretta 6/6. Entrambe le uscite con ⌘Q senza orfani. Restano aperti Windows, uso nativo in parallelo di Claude, carico prolungato e accessibilità. |

La prova lunga è avvenuta prima delle ultime correzioni. Sulla nuova build ho ripetuto i casi interessati con due terminali reali e verificato l’intervallo critico di consegna con un test di concorrenza. I due rapporti tecnici del tester MCP diretto sono locali, avvii alle 07:29 e 08:24. Il workspace sintetico è rimasto sul commit iniziale senza cambi ai file o remoti configurati. Nessun intervento sul progetto reale, pubblicazione o installazione della build ordinaria.

### 19 dicembre · ripresa del collaudo con due account

Proseguimento sullo stesso albero di sviluppo, base pubblica `180b7785`. Coordinamento diretto con il tester MCP del progetto. Obiettivo del blocco, verificare sia la revoca della delega attiva sia la possibilità di ricollegare la chat dopo il passaggio a un secondo account. Il titolare ha autorizzato nel profilo di prova il secondo accesso tramite Claude e ha completato la prima configurazione. Il profilo di prova conserva Main come predefinito.

**Difetto riprodotto nella prova delle 10:18.** La chat trasferita ricorda la parola fittizia e Codex, rimasto sullo stesso processo, riceve `cancelled` con zero collegamenti. La nuova Claude scompare però dal canvas. La chiamata a `peers` segnala la perdita del collegamento. Il controllo del titolo rimuoveva anche una sessione appena ripresa quando Claude creava una copia con identificativo proprio. Se arrivava prima la chiamata allo strumento, il confronto con l’identificativo della sorgente falliva ugualmente.

**Correzione in verifica.** Per un processo Claude avviato con una ripresa esplicita, il controllo del titolo e la prima chiamata usano lo stesso criterio sul primo identificativo effettivo, verificato per processo e account. Se la copia ha un identificativo nuovo, i collegamenti creati durante l’avvio vengono rimossi e gli scambi invalidati. Una notifica tardiva sulla stessa copia non deve cancellare un nuovo collegamento. Una sessione già verificata non può adottare un altro identificativo. Nessun cambiamento a login, archivi, Compare o motore di Continue on.

### 19 dicembre · risultato della correzione multi-account

Nel nuovo collaudo delle 10:41 la stessa conversazione ha completato Main → Connect Test → Main. Il titolare ha gestito le scelte della CLI, inclusa la conferma della copia. Entrambi i cambi hanno annullato una richiesta in corso. Il marcatore iniziale e il parere del secondo account sono rimasti nella conversazione, senza ereditare collegamenti o deleghe. Dopo il primo cambio è stato possibile ricollegare A a D e concludere una nuova richiesta con decisione manuale. Durante questa attesa A e B hanno scambiato messaggi nativi in entrambe le direzioni. D ha continuato ad attendere. Il caso reale riguarda due Claude sullo stesso account durante lo scambio nativo.

Esito tecnico del tester diretto, 8 passi superati, nessuno fallito, un gesto non verificabile per una finestra sovrapposta. Uscita con ⌘Q, 11 processi figli, zero orfani. Superati anche i 95 test mirati e i 20 test Connect con l’eseguibile firmato, in parte sovrapposti. Per i risultati e i limiti vedere [il rapporto di verifica](CONNECT_VALIDATION.md). Nessun cambiamento a Plyloft installato o al progetto reale.

**Proposte successive.** Distinguere il passaggio al nuovo processo dalla disponibilità della chat quando la CLI aspetta una conferma. Offrire il ricollegamento esplicito senza ripristinare vecchie deleghe. Evidenziare le richieste che attendono ancora il ritiro, tenendole distinte da quelle già lette. Rimangono da provare il recupero da un cambio fallito, il mouse nativo e Windows. Per l’uso in assenza della persona serve ancora un meccanismo verificato di ricezione per l’orchestratrice inattiva.

**Verifica finale del blocco multi-account, ore 10:59.** PPVP Tier 1 superato, 11/11. Suite dell’interfaccia su 389 file, 4.687 test superati e un fallimento atteso. Rimane l’avviso non bloccante del simulatore per `cli_seen_take` descritto nel rapporto. Nessuna modifica di schema. Il collaudo tecnico macOS non esaurisce l’accettazione per il rilascio.

### 19 dicembre · quattro miglioramenti autorizzati

Sviluppo sullo stesso albero isolato della versione pubblica 1.181.0, base 180b7785. Il titolare ha chiesto i quattro interventi, rinviando la scelta sul rilascio. Prosegue la divisione approvata con Sol 6.2. Coordinatore responsabile di risveglio mirato e volontario di Claude, trasporto, integrazione e collaudo. Ricollegamento esplicito senza ripristino delle deleghe, stato del cambio account e visibilità dei tempi di attesa in incarichi separati. Test con dati sintetici, nessun invio al terminale da Connect, nessuna risposta alle scelte della CLI, nessun push.

**Integrazione.** L’avviso è facoltativo e separato dalla delega. Per la prova si limitano gli avvisi alle richieste di parere Codex → Claude, su un collegamento verificato nei due sensi, con un massimo di sei avvisi in 35 minuti. Nessun avviso automatico per le semplici note. Il canale nativo di Claude continua a gestire i messaggi ordinari. Il limite visivo di dieci minuti misura il tempo dalla creazione e non dà alcun permesso. Dopo il cambio account il ripristino mostra direzione, sessioni e argomento prima del clic e non riapre gli scambi.

**Verifica indipendente.** La revisione in sola lettura ha segnalato il processo intermedio di Claude, la sovrapposizione di richieste native e pareri, la presenza del pulsante di ripristino senza associazione e il rischio di proporlo mentre la chat è ancora in avvio. Il codice ora risolve il processo della CLI nel gruppo del terminale, dà spazio alle due segnalazioni e verifica anche la nuova sessione associata prima di proporre il ripristino.

**Collaudo tecnico 11:14–11:26.** Nove passi superati, nessun fallimento, un gesto del mouse non verificabile su macOS. Una Claude già istruita e inattiva ha ricevuto l’avviso nativo per una richiesta di Codex. Con delega puntuale, Codex ha concluso in 15 secondi. Alla seconda domanda identica la schermata ha mostrato prima l’attesa del ritiro, poi del parere, infine della persona. Codex ha ricevuto il rifiuto. Il cambio a Main ha annullato una nota in coda. La domanda di copia si è aperta in Focus e il titolare ha scelto nella CLI. Dopo verifica e ripristino esplicito, la nuova richiesta è rimasta in attesa fino all’annullamento. Nessuna delega o attivazione ereditata. Uscita con ⌘Q, otto processi figli, zero orfani. Il [rapporto di verifica](CONNECT_VALIDATION.md) riporta i confini della prova.

**Prima del rilascio.** Ripetere il gesto nel canvas macOS senza finestre sovrapposte, il recupero da un cambio di account fallito e un’attesa lunga con avvisi differiti o rifiutati. Verificare su Windows il percorso manuale. Il sito dovrà ricevere la guida aggiornata. Il rilascio resta una decisione separata del titolare.

**Esito delle 11:35.** Quattro interventi integrati e verificati localmente. PPVP Tier 1 superato, 11/11. Interfaccia su 392 file, 4.711 test superati e un fallimento atteso. Nessun nuovo campo persistito. Rimane il precedente avviso del simulatore per `cli_seen_take`. Nessun push, installazione o rilascio.

### 19 dicembre · consolidamento prima della decisione di rilascio

**In corso, ore 11:48.** Continuazione autorizzata sullo stesso albero di prova, base pubblica 180b7785, 49 file verificati con impronta iniziale 7850bd6598450d8fbe859db74146ff8b865b5d9a3868594efe9c25194186c526. Il coordinatore segue ricezione Codex, sessioni sintetiche prolungate, mouse nativo, integrazione con Remote e collaudo. Sol 6.2 segue il recupero da Continue on fallito nel frontend e i relativi test. Verifica indipendente sul risultato. Nessun rilascio. Nessuna modifica di credenziali, fiducia o configurazione delle CLI.

**Esito della prova lunga, ore 12:23.** Sulla build degli avvisi, cinque terminali reali hanno gestito un ritiro differito, una decisione manuale e un annullamento isolato. Dopo trenta minuti ho chiesto ad A di ritirare la richiesta. D ha concluso autonomamente in 30m 30s. Nessun orfano all’uscita. Il titolare del progetto ha individuato un problema del canvas durante la prova con il mouse. Il pulsante della scheda inferiore restava visibile e poteva alterare la destinazione.

**Interventi.** Corretto l’ordine delle schede, il bersaglio del rilascio, la riattivazione involontaria del connettore e il rilascio fuori dalla finestra. Aggiunti lo stato di ricezione effettiva, l’apertura in Focus di Codex con un messaggio in attesa, la revoca anticipata al rilevamento della nuova conversazione e la gestione delle anteprime dopo un cambio account interrotto. Nessuno strumento scrive nel prompt per riattivare un agente. Confermato con Remote che il Mac resta responsabile delle verifiche.

**Collaudo delle 12:24.** Verificati ricezione attiva di Codex e apertura in Focus di un messaggio ancora in attesa. Il titolare ha segnalato lo scarso contrasto del connettore nel tema scuro. Inoltre, dopo la scelta della cartella corrente in `/new`, la vecchia sessione rimaneva visibile. La nota si è annullata senza essere ritirata. Corretti lo stile compilato, le posizioni delle frecce e il rilevamento della schermata iniziale di Codex 0.178.0. Il test di riconoscimento è passato dopo aver riprodotto il difetto. L’azione di invio continua a richiedere i controlli previsti da Compare.

**Verifica con il titolare, ore 12:41–13:00.** Il pulsante di B è rimasto sotto C. Il gesto C → F ha aperto il modulo per la coppia corretta. Dopo il rilascio il titolare si aspettava di vedere la linea proposta. Aggiunta una linea tratteggiata con indicazione di bozza per i nuovi collegamenti. Segue la direzione del modulo e si distingue dal collegamento effettivo, che richiede il salvataggio. Sulla nuova schermata di Codex la vecchia sessione è stata esclusa dal canvas e la nota annullata senza ritiri. Nessuna nuova chiamata nella conversazione appena aperta.

**Verifica finale del canvas, ore 13:08–13:12.** Dopo i rilievi di `onePrimary` e `zScale` le schede usano i livelli previsti dal progetto. Ripetute con successo le sovrapposizioni in entrambi gli ordini con 5, 10 e 15 sessioni su Chrome e in WebKit. Nella build firmata il titolare ha confermato la linea di bozza e il modulo dopo il trascinamento. Il salvataggio ha aggiunto il secondo collegamento. Annullare la proposta di un terzo ha conservato i primi due. Sei verifiche superate, dieci processi figli, zero orfani. Tester libero.

**Chiusura locale, ore 13:34.** PPVP Tier 1 superato, 11/11. Superati i test Rust e i 392 file di test dell’interfaccia, con 4.726 test superati e il fallimento intenzionale del banco di prova. Build ordinaria priva del ponte del tester. Resta il precedente avviso del simulatore per `cli_seen_take`. Nessun nuovo campo persistito. [Rapporto e limiti](CONNECT_VALIDATION.md). Nessuna pubblicazione o installazione.

**Raccomandazione.** Tenere Connect sperimentale e facoltativo su Mac. Prima di affidargli il coordinamento senza supervisione, provare la sospensione del Mac e gli avvisi bloccati, ripetere il ciclo tra account sulla versione candidata e verificare la ripresa da un’interruzione in un profilo isolato. Restano da verificare il menu di ripresa e il percorso manuale su Windows. La scelta della versione, la tappa del tutorial e la copia della guida sul sito restano per il rilascio da decidere insieme.

### 19 dicembre · beta privata su macOS

**Avvio, ore 14:34.** Scelta del titolare, opzione 2. Modalità Direct per il tester condiviso, prove tecniche da Codex in Connect Lab con dati sintetici. Nessuna installazione o pubblicazione. Base pubblica 180b7785, 51 file locali verificati con impronta f85e6f07ca3643f9ceed1d6b9a6d9aceef332945368271f287e2dd0521ed2c65. Candidata di prova firmata con identificatore separato com.mbadv.ply.test, eseguibile 253a0b474644f399ab711e64b8f2092f969c914c906a961c946f62a5c700c366. Il numero di versione resta 1.181.0. Il coordinatore segue i cinque terminali, il cambio account, la ripresa, le notifiche, la simulazione prolungata e le verifiche di carico. Prova di sospensione reale solo insieme al titolare. Windows richiede una macchina disponibile.

**Esito del 19 dicembre, ore 16:03.** Beta privata completata nel laboratorio macOS, con i limiti del [rapporto di verifica](CONNECT_VALIDATION.md). Tre prove native distinte. La prima ha verificato lo stop del Mac durante un’attesa. La seconda ha confermato il riconoscimento del menu di Claude in griglia stretta, il ciclo Main → Connect Test → Main senza ereditare deleghe e un ritardo di revoca su `/resume`. La terza, dopo la correzione, ha verificato la revoca alla selezione della conversazione Codex e l’annullamento della nota senza ritiri. Nessun processo di prova orfano. Otto ore simulate con 480 richieste e 240 cicli di navigazione del canvas in una prova separata. Il registro distingue le simulazioni dalle prove con le CLI.

**Verifica e decisione.** PPVP Tier 1 superato alla ripetizione, 11/11. Il test intermittente di Next Improvement e l’avviso preesistente del simulatore sono documentati. Mantenere Connect facoltativo e limitare le prove a Connect Lab. Prima di ampliare il perimetro consigliamo di verificare nel profilo isolato una sostituzione interrotta, la riapertura di Codex con nuovi collegamenti e un avviso bloccato dalla CLI vera. Per Windows resta il collaudo del percorso manuale. Un eventuale rilascio richiede la decisione del titolare e l’allineamento di versione, tutorial e guida sul sito. Nessun commit, push o rilascio.

### 19 dicembre · Connect 6–9, prosecuzione in laboratorio

**Obiettivo attivo.** Completare in sequenza il lavoro residuo prima di una decisione sulla pubblicazione. Base locale `plyloft/plyloft` v1.181.0, 180b7785, 53 file verificati con impronta `f8cfec1348914adec88854628890ed59468c78bb02cd47a26579ff39117f6301`. Coordinamento e implementazione Direct in copia isolata, senza altri autori. Solo prove sintetiche in Connect Lab, nessuna installazione o pubblicazione.

| Fase | Obiettivo e verifica | Stato |
|---|---|---|
| 6 | Ricezione Codex. Provare due recapiti successivi allo stesso destinatario, revoca, riavvio e scadenza. Nessun input simulato da Connect. Verifica separata della reale disponibilità a turno concluso | Superata nel perimetro concordato, PPVP 11/11 |
| 7 | Eventi in lettura, prerequisiti per revisione e risultati associati al lavoro | Superata in laboratorio, PPVP 11/11. Prova esterna reale aperta |
| 8 | Deleghe limitate, avvisi alla persona e riepilogo delle attese | Implementata, PPVP 11/11. Banner macOS da confermare |
| 9 | Regressioni, recupero, prestazioni, accessibilità e prova per piattaforma | Parziale, vedere la matrice T01–T15 |

Il canale di ricezione è una fase tecnica con verifica PPVP e prova nativa prima di estendere l’automazione. Il risveglio a turno chiuso e l’ascolto cooperativo hanno criteri distinti. Un messaggio in coda non vale come ricezione.

**Decisione del titolare, fase 6.** Accettato per questa fase l’ascolto cooperativo di Codex con un avvio esplicito, per 35 minuti dalla preparazione o sei recapiti, al primo limite raggiunto. Dopo lo stop i messaggi restano in attesa di un ritiro. Il risveglio a turno terminato rimane fuori dalle capacità verificate. Passaggio alla fase 7 dopo i controlli.

**Esito delle 16:54.** Fase 6 completata nel perimetro concordato. Due note da Claude e Codex consegnate allo stesso Codex, terza in coda dopo lo stop. Corretto il tempo massimo indicato inizialmente. Nella riprova fra due Codex verificati parere, decisione della persona, riavvio esplicito, pausa e ripresa senza riattivazione. I limiti di tempo e di numero sono verificati nei test del motore. PPVP 11/11. [Evidenza e limiti](CONNECT_VALIDATION.md). Nessuna pubblicazione.

**Avvio fase 7.** Base locale di 54 file già verificati con impronta `94e1c29b872a35a62044ebe7f8e38a5b68f4fa8f4bde2393e2537bc0a40e6ce6`. Stessa modalità Direct e stesso laboratorio. Le condizioni tecniche devono distinguere commit del lavoro, commit del prerequisito e risultato dichiarato da un agente. Solo letture esplicite per repository, revisione e condizione. Nessun richiamo al flusso Ship, a riparazioni o pulizie. Verifiche con risposte sintetiche, compreso il caso di CI verde su revisione diversa.

**Esito delle 18:08.** Fase 7 collaudata nel perimetro di Connect Lab. I prerequisiti GitHub sono facoltativi. Vincolano le richieste automatiche su un collegamento verificato e sono ricontrollati dopo la decisione. L’agente può riferire la ripresa, il completamento o il blocco ai destinatari originali. Nel tester un parere positivo simulato con delega è rimasto fermo senza riscontro della CI. In un secondo scambio, con decisione manuale, sono arrivati entrambi i resoconti. Verifiche GitHub con dati sintetici e schema pubblico, nessuna richiesta verso repository reali. Su indicazione del titolare corretto separatamente il solo test di Next Improvement relativo alla collisione del nome del ramo. Prima verifica 10/11, ripetizione integrale 11/11. [Evidenza e limiti](CONNECT_VALIDATION.md).

**Avvio fase 8.** Direct, stesso laboratorio e base verificata di 58 file al termine della fase 7. Il titolare ha scelto una richiesta come delega iniziale e, su scelta esplicita, fino a tre entro gli stessi 35 minuti per coppia, argomento e commit. Avvisi in Inbox e barra laterale, con avviso di sistema per attese prolungate solo quando gli avvisi di sessione sono attivi e il workspace è lontano. Permessi CLI invariati. Nessuna pubblicazione.

**Esito delle 18:46.** Fase 8 implementata. Con quattro richieste consecutive sullo stesso collegamento le prime tre hanno ottenuto una risposta delegata, la quarta ha atteso la persona. Confermato il percorso da Inbox e l’avviso per un messaggio in attesa da oltre dieci minuti. Corretta la navigazione da un altro workspace, verificata con una barra laterale renderizzata. Due account Claude in parallelo hanno ricevuto ciascuno il messaggio previsto. Otto passi superati, nessuno fallito e un banner di sistema non verificabile. PPVP 11/11, compresi i test della barra e di Compare. Coordinamento Direct e autorizzazioni invariati.

**Fase 9, verifiche locali.** Prova aggiuntiva di Compare con due coppie, testo modificato e selezione. In Chrome e WebKit sintetici fino a 15 terminali xterm con WebGL. Dettagli, misure e limiti nella [matrice](CONNECT_VALIDATION.md#matrice-di-riscontro). Windows non disponibile sul Mac di prova. Restano esclusi progetti reali, pubblicazione, modifiche agli account e interventi sui permessi delle CLI.

**Ore 18:50.** Ricompilata e firmata la build di prova con l’ultima correzione della barra. Avvio a freddo superato, tre passi su tre. Le quattro sessioni restano riapribili manualmente e nessun collegamento, scambio o delega si riattiva. [Rapporto e prove aperte](CONNECT_VALIDATION.md). Nessun commit, push, installazione o rilascio.

**19 dicembre, fase 9, ore 18:52.** Continuazione Direct richiesta dal titolare, base v1.181.0 verificata in entrambe le copie, 69 file con impronta `005f3e963384c35a28e3f2441a9117b94aad285268df1d097a1d582b74d99739`. Solo Connect Lab. Priorità al recupero dopo il rifiuto della copia fra account a menu aperto da oltre dieci secondi, revoca delle autorizzazioni e controllo degli avvisi di sistema. Scelte nelle CLI riservate al titolare. Nessun intervento su login, fiducia del Mac, progetti reali o pubblicazione.

**19 dicembre, estensione della fase 9.** Il titolare ha autorizzato la correzione del canale comune su macOS dopo il rifiuto degli avvisi Connect e di fine turno da parte di macOS. Mantenere consenso esplicito, preferenze, destinazioni e limiti. Verificare anche la consegna ordinaria in Connect Lab. Nessuna modifica alle autorizzazioni, alla pubblicazione o alle regole dei terminali.

**19 dicembre, ore 20:05.** Fase 9 parziale. Risolti e verificati in Connect Lab il recupero del cambio account interrotto oltre i dieci secondi e il rifiuto delle notifiche macOS. Verificati anche gli avvisi ordinari di Codex, la nota in coda, il clic confermato dal titolare, la scadenza reale dopo 35 minuti e la bozza del destinatario su cinque terminali. PPVP finale 11/11. Nessun orfano. [Risultati e prove mancanti](CONNECT_VALIDATION.md#matrice-di-riscontro). Restano in particolare le prove assistite e quelle esterne al Mac di laboratorio. Nessun commit, push o rilascio.

**19 dicembre, ore 20:35.** Prosecuzione Direct del collaudo di fase 9, richiesta dal titolare. Verificata la corrispondenza degli 81 file con la copia pubblica locale e la firma del tester. Windows escluso per indisponibilità della VM. Priorità a due coppie Compare, consenso e rifiuto, recupero, accessibilità, latenza e isolamento fra Ship e Connect. Dati sintetici, nessuna pubblicazione.

**19 dicembre, ore 21:56.** [Ulteriori prove di fase 9](CONNECT_VALIDATION.md#19-dicembre--verifiche-aggiuntive-nel-laboratorio). Due coppie Compare, dettatura e cambio workspace con bozze integre. Rifiuto nel terminale e confronto con la CLI separata in modalità automatica. Verificate CI e condizione sul ramo su GitHub, con annullamento e successiva delega singola. Unica eccezione autorizzata per le scritture esterne, due rami sintetici e una PR nel repository privato di laboratorio. Ship provato in simulazione. 104 risposte su 104 nella misura con 5, 10 e 15 shell. Nessun intervento sul prodotto o pubblicazione di Plyloft. Per completare la verifica restano le condizioni della matrice, in particolare lo stop oltre 35 minuti, la lettura VoiceOver e Windows.

**20 dicembre, ore 10:14.** Ripresa Direct richiesta dal titolare dopo l’interruzione del collaudo notturno. Base 1.181.0, 180b7785, 81 file con impronta iniziale 12ba6879b9c16f8342da66e1002d4c83c90d49e00dbff31f0f9bd63b30b0387f. Copia di sicurezza verificata e nuovo ambiente di sviluppo persistente. Ripristinare i quattro interventi su gruppi e indicatori, ripetere i controlli, compilare e provare il tester firmato appena disponibile. Restano esclusi i progetti reali, le scelte nelle CLI, i cambi ai permessi e la pubblicazione.

**20 dicembre, ore 11:05.** Priorità alla continuità fra account Claude, già inclusa nel collaudo Direct. PPVP ha rilevato un collegamento mancante alla fine di un cambio delle cartelle. Stesso errore in 6 prove isolate su 200 con profili temporanei. In 1.181.0 il registro può scomparire prima del rilascio del blocco. Isolare la correzione in un commit locale distinto, senza cambiare permessi, criteri di condivisione, tempi massimi o avvio sul thread della finestra. Ripetere le verifiche di concorrenza, PPVP e la prova con i due profili del laboratorio.

**20 dicembre, ore 11:39.** PPVP 11/11 al secondo passaggio. La [verifica conclusiva](CONNECT_VALIDATION.md#verifica-conclusiva-del-20-dicembre) riporta i limiti e i controlli assistiti. Con Codex 0.179.0 su Mac, attesa reale di oltre 30 minuti con pareri di Claude e Codex, singola risposta del richiedente e note tra Codex. Verificati conteggio Inbox a finestra nascosta, isolamento di due coppie, pausa e rifiuto, tre sessioni Claude su due profili e correzione della sincronizzazione delle cartelle. L’ascolto Codex resta limitato a sei messaggi o 35 minuti. Nessun rilascio.

**20 dicembre, ore 19.** Verifiche Direct su `feature/connect-181`, revisione locale `32ea2a1` sulla base `180b7785`. Confronto isolato con Remote desktop, interruzioni e duplicati, carico prolungato, leggibilità degli avvisi e aggiornamento della matrice. Nessun intervento sulla copia di Remote. Stop prolungato rinviato, nessuna pubblicazione.

**20 dicembre, ore 19:49.** [Esito Direct](CONNECT_VALIDATION.md#compatibilità-desktop-e-interruzioni) sulla stessa candidata. Trasferimenti Claude, cambi conversazione e VoiceOver nel laboratorio assistito, 16/16. Combinazione desktop con Remote solo in copia, PPVP 11/11, ponte firmato e prove di revoca. [Carico nativo](CONNECT_VALIDATION.md#carico-nativo-su-quindici-shell) con 623 risposte su 623, controllo dei tempi del tester fallito. Prima di abilitare la scrittura mobile occorre coordinare la verifica dell’attesa sul Mac. Aperte le verifiche di temporizzazione, lo stop fisico prolungato e le altre voci della matrice. Nessun rilascio, nessuna modifica al codice di produzione in questa verifica.

**20 dicembre, interfaccia.** Prosecuzione Direct su `feature/connect-181` a partire da `32ea2a1`. Rendere riconoscibili le schede e i menu che richiedono attenzione, chiarire la riconnessione di Codex e verificare Compare e Connect insieme su schermi diversi. Restano invariati identità, permessi, ciclo di vita e inoltro manuale. Il titolare ha segnalato anche la perdita del nome dato con la matita dopo cambio account e riapertura. Verificare la precedenza tra registro locale e titolo della CLI, compatibilità dei dati e ripristino del nome automatico. Prove mirate, verifica visiva e PPVP in copia isolata. Nessuna pubblicazione.

**20 dicembre, ore 21:09.** [Interfaccia e continuità del nome](CONNECT_VALIDATION.md#matita-compare-e-primo-utilizzo). Compare rimane disponibile per un singolo passaggio manuale. Connect guida la preparazione di nuove chat, conta quelle con strumenti verificati e distingue le richieste in coda dalle revisioni iniziate. La matita ha precedenza su un vecchio nome letto durante la copia fra account. Ultimo collaudo su Mac 5/5. La capacità di orientarsi senza aiuto va ancora provata con persone al primo utilizzo.

**20 dicembre, secondo ciclo di usabilità.** Direct da `6f7b70c`. Obiettivi verificati su Mac nella copia di laboratorio di `feature/connect-181`. Rendere riconoscibili le chat da configurare e quelle in ascolto, portare le decisioni in testa alle richieste e distinguere le conversazioni omonime in Resume. Nessuna modifica a invio, permessi, identità o persistenza. Test mirati, PPVP e collaudo nel laboratorio sintetico. [Risultati e limiti](CONNECT_VALIDATION.md#secondo-ciclo-di-usabilità). PPVP 11/11 e collaudo tecnico diretto 7/7.

**20 dicembre, consolidamento notturno.** Direct da `371d845`, ramo locale `feature/connect-181`, prove in copie separate. Il titolare ha approvato il piano di verifica e la correzione del simulatore. Obiettivi in corso per la leggibilità del canvas, il carico, le interruzioni, la protezione del multi-account e di Compare. Verificare su dati sintetici, preparare le note e una candidata locale con backup. Nessuna installazione o pubblicazione. Restano alla persona le scelte nelle CLI, lo stop fisico e le autorizzazioni di sistema.

**21 dicembre, chiusura del ciclo notturno.** Direct da `371d845`. [Prove, risultati e limiti](CONNECT_VALIDATION.md#consolidamento-notturno-del-20-dicembre). Corretti il clic sulle frecce sovrapposte, la leggibilità del canvas, le bozze e le conferme diventate obsolete. PPVP 11/11 e collaudo tecnico macOS 8/8 con Claude e Codex. Dopo i ritardi del primo collaudo sotto carico, prove brevi e prolungate sulla candidata firmata con 1.380 comandi in shell sintetiche, nessun timeout. Rimangono da verificare la sospensione fisica lunga, Windows e i casi non riprodotti della matrice. Bozza delle note pronta per la valutazione del titolare. Nessun push, tag o rilascio.

## 21 dicembre · Dopo LAB-26 e LAB-27

Base locale `feature/connect-181`, 0245680. Intervento Direct autorizzato nel solo
Connect, senza pubblicazione. Obiettivo: riconoscere nome e ruolo senza usare
etichette come identità, consegnare i motivi di rifiuto, distinguere argomento
e domanda e scegliere esplicitamente il revisore delegato. Validare il ponte
locale, il cambio account, i limiti delle deleghe e PPVP. Restyling rinviato.

**Esito del ciclo.** [Identità e decisioni](CONNECT_VALIDATION.md#identità-e-decisioni-del-21-dicembre).
PPVP 11/11 e collaudo tecnico diretto su Mac 9/9. D ha individuato A per nome
e ruolo, ha ricevuto il parere delegato sulla domanda separata dall’argomento,
poi il motivo dell’obiezione di A e infine quello del titolare. La prova
LAB-30 ha verificato il ritorno dal turno in attesa dopo oltre 31 minuti.
Restano i limiti di piattaforma e i casi aperti della matrice precedente.
Nessuna pubblicazione.

## Preparazione locale della 1.182.0

21 dicembre 2026. Direct su `next/1.182.0` dalla base Connect `fe22d4b`.
Obiettivo del ciclo di preparazione locale per macOS e aggiornamento della
guida. Allineare versioni, novità e note. Verificare PPVP sulla candidata,
la generazione della guida e il sito. Remote resta separato. La pubblicazione
di app e sito, la firma e il collaudo installato sono passaggi successivi.

Il titolare ha scelto per la sola 1.182.0 il DMG pubblico per Mac Apple
Silicon con installazione manuale. Prima della verifica Windows sulla VM,
il download Windows e il canale di aggiornamento di entrambe le piattaforme
restano sulla 1.181.0. Il proprietario esegue i comandi di rilascio.

Il 21 dicembre il titolare ha approvato il titolo e i testi della candidata.
Il controllo del sorgente destinato alla PR deve includere messaggi e
indirizzi dei commit. Le liste di controllo restano esterne al progetto.

Verifiche locali della candidata del 21 dicembre. PPVP 11/11, compreso
l’avvio in Chrome. Le prove isolate di pubblicazione coprono anche i
tentativi successivi, il canale incompleto e il controllo dopo il caricamento.
Dopo la precisazione sul download Windows, ricontrollati i 13 passi del
tutorial, le 98 prove di copertura, le novità, le due build del sito e i
collegamenti in cinque lingue. Conferma del canale stabile in sola lettura.
In attesa di PR, CI, firma e convalida della distribuzione. Nessuna prova VM.
