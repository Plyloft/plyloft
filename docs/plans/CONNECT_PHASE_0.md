# Plyloft Connect · Fase 0

Prova di fattibilità · 18 dicembre 2026 · macOS 27.2.1, Apple Silicon · Base Plyloft 1.181.0

## 01 · Cosa possiamo costruire

**Via libera al primo test integrato su Mac.** Codex D ha chiesto un parere a Claude A, ha aspettato 30 minuti e ha proseguito una sola volta nella stessa conversazione. Il test è riuscito al terzo tentativo. Il primo obiettivo è rendere ripetibile questo flusso dentro Plyloft.

| Esigenza della squadra | Risultato | Decisione proposta |
|---|---|---|
| D chiede ad A e si ferma | Decisione dopo 30 min e 3,757 s. Nessuna chiamata intermedia al modello da D | Provare il flusso in sola lettura nella build di test |
| B scrive ad A con Claude Code | Consegna nativa verificata, inclusa una chat inattiva | Conservare il canale nativo |
| Due Codex nella stessa cartella | Identità distinte alla chiamata, confermate sulla stessa cronologia | Abbinare al lancio e verificare a ogni ritiro |
| Scrivere a un Codex che ha finito | Il comando di coda rifiuta la modalità isolata della tile | Prossimo turno o consegna manuale |
| Approvare operazioni sensibili | Il test scambia solo codici senza effetti operativi | Deleghe e scritture escluse |

**Cosa cambia per te.** Con cinque sessioni puoi lasciare a D una richiesta precisa e vedere se A l’ha presa in carico. Il prototipo tecnico dimostra la ripresa di D quando A risponde. Per contattare un Codex che ha già chiuso il turno resta necessario il prossimo turno o un tuo intervento.

**Confine della prova.** Le CLI sono autentiche, le attività sono sintetiche. Ho usato un banco esterno con terminali reali. Nessuna funzione installata in Plyloft e nessuna interazione con le sessioni del progetto reale.

## 02 · Il caso dei trenta minuti

D e F sono due Codex nella stessa cartella. A e B sono due Claude. Ogni sessione ha un terminale e un processo distinti. Il banco ha avviato F prima di D nella prova lunga, invertendo la sequenza di lancio della prova breve. B e F hanno ciascuno completato un controllo iniziale con un proprio codice. Poi sono rimasti a riposo.

**Metodo.** D chiede un parere. Il coordinatore rende disponibile la condizione per approvare solo dopo 1.800 secondi. Nelle prime due prove trattiene l’intera richiesta. Nella terza comunica subito la richiesta e ritarda solo l’esito di cui A ha bisogno. La pausa riproduce un ritardo di disponibilità. Il tempo è reale, senza accelerazione dell’orologio. A deve leggere il codice casuale, constatare lo stato sintetico READY e restituire la decisione associata al codice. Il coordinatore ripresenta la stessa decisione alla sua funzione di accettazione e controlla che la seconda venga rifiutata. D deve stampare una ricevuta imprevedibile che il prompt iniziale non contiene.

| Configurazione | Risultato dopo 30 min | Effetto |
|---|---|---|
| 1 · Quattro sessioni, ritiro silenzioso | Claude interrompe dopo 1.800 s, circa 3 s prima della disponibilità del ticket | Nessuna decisione. D si arresta, F e B estranei |
| 2 · Due sessioni, attesa lunga di Codex | Claude interrompe dopo 1.800 s, circa 2 s prima della disponibilità del ticket | Nessuna decisione. D si arresta |
| 3 · Quattro sessioni, ricevuta e avanzamento | Decisione dopo 1.803,757 s. Un solo turno di D completato | Una conferma, una decisione accettata, duplicato respinto. B e F estranei |

Il limite di inattività di Claude è emerso due volte dalla notifica di errore della CLI. Nelle prime due prove A ha iniziato ad ascoltare prima dell’invio di D. Il timeout di silenzio è scaduto mentre il banco tratteneva il ticket. Una funzione del banco ha poi prodotto un risultato, ma Claude non lo ha acquisito. Registrare «consegnato» in quel punto sarebbe stato un errore.

**Terza prova.** Ho modificato il solo banco. A prende subito in carico il ticket e risponde con una ricevuta correlata. Il coordinatore accetta una decisione solo dopo la disponibilità del risultato, mai alla ricezione del semplice ACK. Ho predisposto notifiche di avanzamento MCP a intervalli di sette minuti quando il client fornisce un token e un timeout di 2.100.000 ms sul solo server Claude di prova. Ho anche adottato la modalità terminale ordinaria, con gli strumenti limitati. Il ponte ha emesso quattro notifiche di avanzamento per ogni lato. In Codex, tra la chiamata e la risposta non compare alcuna nuova richiesta al modello. Il conteggio di Claude include la notifica di completamento del lavoro in background. Più variabili sono cambiate insieme. Questa prova valuta l’intera configurazione, senza attribuire l’esito a un singolo parametro.

### Cronologia del terzo tentativo

| Ora italiana | Evento | Effetto osservato |
|---|---|---|
| 22:55:38 | D chiede il parere | Si apre l’attesa |
| 22:55:40 | A conferma la ricezione | D resta in attesa |
| +7, +14, +21, +28 minuti | Avanzamento tecnico sui due lati | Nessun nuovo turno di D |
| 23:25:38 | Condizione disponibile | A riceve la notifica |
| 23:25:42 | A restituisce la decisione | Una sola accettazione, risposta a D |
| 23:25:44 | D conclude | Ricevuta esatta una volta nella conversazione originale |
| 23:25:50 | Controllo finale | Quattro terminali chiusi, quattro processi MCP terminati |

I tempi nella cronologia sono arrotondati al secondo. La durata di 1.803,757 secondi è misurata con orologio monotono fino alla decisione, prima della risposta finale di D. Le due chat di controllo hanno ciascuna un solo turno di prova, senza il ticket o la ricevuta delle altre chat. L’ultima verifica di processo non ha trovato corrispondenze con la cartella di laboratorio.

### Perché ho ripetuto l’attesa

Nella prima prova il turno di Codex è rimasto aperto. La CLI ha però restituito il controllo al modello dopo circa 31 secondi e poi dopo ulteriori 301 secondi. Una sola domanda visibile può quindi comportare più richieste al modello. Nella seconda prova ho chiesto esplicitamente a Codex un’unica attesa di 1.900.000 ms. Il timeout dello strumento era di 1.980 secondi. Nel primo caso ho contato quattro chiamate intermedie a wait. Nel secondo non ho osservato ulteriori chiamate al modello nei primi trenta minuti dopo la richiesta. L’istruzione data al modello non costituisce una garanzia per le versioni future.

**Claude ha un comportamento diverso.** Dopo 120 secondi ha trasferito la chiamata MCP in background e ha concluso la risposta iniziale. La sessione resta disponibile. Il rilascio del turno e il timeout di inattività sono due fenomeni distinti. Se l’attesa riguarda il richiedente Claude, occorre impedire con regole esplicite che il lavoro vincolato prosegua mentre la CLI è libera. Su un terminale arbitrario questo vincolo non è stato dimostrato.

**Limiti.** Il tempo prima della disponibilità di A è stato imposto dal banco. Non ho simulato un vero rilascio, la capacità degli agenti di capire da soli quali decisioni richiedere o un blocco generalizzato dei comandi. L’assenza di turni periodici si verifica tramite gli eventi registrati dalle CLI. Non equivale a una misura di costo o fatturazione del provider.

## 03 · Le sei direzioni

Una riga misura l’andata della richiesta e il ritorno della decisione. Tempi dal ricevimento della richiesta alla decisione nel coordinatore, inclusi 4 secondi di ritardo intenzionale per la prima riga e 2 per le altre. Ogni prova breve ha usato una coppia nuova. La prima includeva anche le due chat di controllo. In queste sei prove il trasporto era MCP anche tra i due Claude, esclusivamente per confronto in laboratorio. Per il prodotto resta prioritario il canale nativo.

| Richiesta | Tempo | Risposte finali esatte | Seconda decisione | Risveglio a riposo |
|---|---:|---|---|---|
| D Codex → A Claude | 5,205 s | 1 per chat | Respinta | Prova separata |
| A Claude → D Codex | 4,783 s | 1 per chat | Respinta | Non provato |
| D Codex → F Codex | 3,825 s | 1 per chat | Respinta | Non provato |
| F Codex → D Codex | 3,873 s | 1 per chat | Respinta | Non provato |
| A Claude → B Claude | 3,388 s | 1 per chat | Respinta | Nativo separato |
| B Claude → A Claude | 3,128 s | 1 per chat | Respinta | Nativo separato |

**Condizioni comuni.** macOS 27.2.1, Claude Code 2.1.353 e Codex CLI 0.178.0. Una richiesta e una decisione accettata per coppia. Entrambi gli agenti erano già istruiti a partecipare. Un turno iniziale per partecipante, una risposta finale verificata per partecipante, nessun altro turno richiesto dal banco. Nessun ponte MCP rimasto attivo al controllo finale delle prove brevi. I messaggi di prova possono comparire nelle cronologie delle CLI.

**Lettura corretta.** Questi numeri verificano che le coppie si scambino dati. Una singola osservazione per direzione non misura l’affidabilità o la latenza attesa. Il test copre una chiamata di ritiro aperta. Non autorizza l’invio incondizionato a tutte le chat della griglia.

## 04 · Claude e la messaggistica già in uso

Ho mantenuto distinti il canale Claude Code e il ponte Connect. Nel primo test lo strumento sintetico risultava invisibile. Rendendolo individuabile tramite ToolSearch, Claude ha effettuato la chiamata e ha restituito il codice previsto.

| Scenario | Risultato osservato |
|---|---|
| Claude con `--restricted` | Due tentativi con destinatario non raggiungibile per nome. Nel secondo non risultava il socket atteso del processo |
| Terminale ordinario con il solo SendMessage | Identificato il socket del processo ricevente, inviato un PING e osservata una sola risposta PONG dopo che la chat era tornata a riposo |
| B scrive ad A durante l’attesa di D | Un PONG nativo, una decisione per D e una risposta finale di D. Il codice di B è assente dalla conversazione di D |
| A resta disponibile in background | Dopo 127 secondi la chiamata era in background. A ha risposto a B prima ancora dell’avvio di D. A ha poi elaborato la richiesta arrivata da D, con una sola decisione e una sola risposta di D |

Il mittente nativo di prova era vincolato da un controllo locale sul destinatario, sul testo e sul numero di invii. La prova positiva ha usato l’indirizzo verificato del processo. Sono cambiate sia la modalità di avvio sia la forma dell’indirizzo. I dati non isolano la causa esatta dei tentativi falliti.

**Decisione.** Per le chat Claude conservare le regole native. Verificare la disponibilità effettiva del canale senza scansioni indiscriminate, senza far passare il ponte per un figlio fidato di Claude e senza ritrasmettere il messaggio. Riferimento per la distinzione tra recapito, messaggio trattenuto e rifiuto nella [documentazione di Claude Code](https://code.claude.com/docs/en/cross-session-messaging).

## 05 · Identità, interruzione e permessi

### Come distinguere due Codex

La prova più restrittiva ha aperto due Codex con **la stessa cartella e lo stesso CODEX_HOME temporaneo**. Le due richieste iniziali erano uguali. Ciascun terminale ha ricevuto un valore diverso e ciascuna risposta è comparsa esattamente nella propria conversazione. I metadati MCP `threadId` e `sessionId` corrispondevano alla conversazione registrata da Codex. L’ordine delle chiamate era diverso da quello di apertura.

Una riapertura esplicita con `codex resume` ha aggiunto un secondo turno alla conversazione giusta. Entrambi gli identificativi sono rimasti gli stessi. Il terminale e il processo sono cambiati. **Una conversazione riconosciuta può recuperare il proprio ruolo, ma una delega deve scadere al cambio di processo.**

Nel prodotto il coordinatore deve verificare insieme workspace, tile, generazione del processo, account, copia di lavoro, canale e conversazione. I campi MCP osservati sono un indizio da corroborare. Non sono una firma. Il banco di prova usa socket locali separati e riferimenti temporanei. Non resiste per costruzione a un processo ostile dello stesso utente che legga gli argomenti di avvio. Nessuna operazione sensibile può dipendere da questo prototipo.

### Cosa succede se qualcosa va storto

| Prova | Evidenza | Indicazione per il prodotto |
|---|---|---|
| Codex inattivo, thread di prova noto | `codex --no-daemon queue` termina con codice 1. Nessun nuovo turno osservato | Non avviare un demone condiviso come ripiego |
| Approvazione manuale | Chiamata richiesta nel turno, nessuna invocazione al ponte e nessun completamento in 16 secondi. Sessione chiusa senza interagire | Trattare come attesa. Il solo tempo trascorso non prova quale schermata fosse visibile |
| Richiesta soggetta ad approvazione con `-a never` | Tentativo registrato, zero invocazioni al ponte e risposta DENIED | Rispettare il rifiuto |
| Interruzione e risposta tardiva | Vecchio processo chiuso, socket non raggiungibile. Primo tentativo con errore di scrittura su canale chiuso. Secondo con errore gestito e nessun reinvio | Mostrare consegna incerta, chiedere una nuova decisione |
| Nuova sessione nella stessa cartella | Nuovo ID, una sola risposta propria, nessuna vecchia ricevuta nella nuova cronologia | Non riassegnare richieste pendenti per nome o posizione |

Il rifiuto di `queue` riguarda precisamente l’opzione isolata. L’[implementazione della coda](https://github.com/openai/codex/blob/rust-v0.178.0/codex-rs/tui/src/session_queue_commands.rs) usa input utente e la [memorizzazione locale](https://github.com/openai/codex/blob/rust-v0.178.0/codex-rs/state/src/runtime/queued_items.rs) può conservarlo. Ho escluso la coda condivisa per evitare di attribuire il messaggio alla persona o lasciare un input pendente.

## 06 · Cosa è stato verificato in Plyloft

Base pubblica `plyloft/plyloft`, tag `v1.181.0`, commit [180b7785](https://github.com/Plyloft/plyloft/tree/180b7785bea54c87e1d5d307eae16ae289d43dd6). Test eseguiti su una copia del tag, con le dipendenze disponibili localmente. Il primo avvio Rust ha segnalato il binario di supporto assente dall’archivio Git. Ho copiato nella fixture il binario locale della stessa copia di lavoro e ripetuto la compilazione.

| Verifica | Esito |
|---|---|
| Vitest · CompareBar, CompareStore, CompareTwoPairs, CompareEditSelect, ContinueOn | 204 su 204. jsdom ha segnalato il supporto canvas mancante. Nessuna verifica grafica deducibile |
| Rust · Compare e selezione di `--no-daemon` | 107 su 107 |
| Rust · terminal_sessions_tests | 55 su 55, incluso il caso di due Codex ambigui e non assegnati |
| Contratti TypeScript | Esiti positivi per tileHeaderStatus, compareView, quitGuard, warmedEviction e continueOn |

**Cosa non dimostrano i test.** Sono verifiche della base precedente all’integrazione. Non provano che una futura integrazione preservi Compare, il focus, i menu, le bozze o il ciclo di vita. Nessuna modifica applicativa, nessun PPVP completo o walkthrough di una nuova build. Nessuna revisione indipendente. Claude ha partecipato solo come terminale di prova.

### Come ripetere la verifica

1. Creare una cartella vuota dedicata e un ambiente Codex temporaneo. Usare l’autenticazione locale delle CLI ufficiali senza leggere i segreti. Predisporre una nuova sessione Claude con UUID per ciascun ruolo.
2. Avviare le TUI in terminali distinti con `portable-pty 0.8.1`, PATH ereditato e dimensioni 145 × 42. Nessun prompt inviato come battitura. I prompt di prova sono argomenti iniziali. L’unico input del driver è la risposta alla richiesta della posizione del cursore del terminale.
3. Collegare un processo MCP su stdio per ciascun ruolo, con un solo strumento sintetico e un socket temporaneo per processo. Configurare Codex con `--no-daemon`, `read-only`, tool timeout di 1.980 secondi, e Claude con `dontAsk`, server strettamente selezionati e `MCP_TOOL_TIMEOUT=1980000`. Per la configurazione riuscita aggiungere il timeout per server, la ricevuta e gli aggiornamenti descritti nel capitolo 2. La prova nativa richiede un avvio distinto con SendMessage. Non cambiare i permessi di sessioni esistenti.
4. Generare ticket e ricevute casuali distinti. Contare richieste, decisioni accettate, ripetizioni, risposte finali esatte e turni, confrontando i dati delle sole conversazioni sintetiche. Rifiutare destinatari non verificati. Ripetere con la stessa cronologia per i due Codex, con chiusura e con Resume.
5. Chiudere solo i gruppi di processi della prova, verificare gli identificativi ancora attivi e rimuovere i dati temporanei del banco. Le CLI gestiscono le proprie cronologie. Il rapporto non contiene trascrizioni, token o identificatori di conversazioni reali.

## 07 · La prossima decisione

Prima della griglia, costruire una sezione minima nella build di test. Servono un’associazione esplicita per sessione, un solo parere senza effetti operativi e quattro stati visibili. **In attesa**, **ricevuta da A**, **decisione verificata**, **consegna incerta**. Usare il canale nativo per Claude quando disponibile. Con Codex, tenere separati ritiro già aperto e messaggio spontaneo. Se l’attesa si interrompe, sospendere e mostrare il motivo senza ritentare in automatico.

**Prima di dichiarare la Fase 0 chiusa per il prodotto** occorre ancora ripetere le prove in una build di test con il vero avvio Plyloft, profili e cartelle reali di prova, su Mac e Windows. Su questo Mac non ho trovato un ambiente Windows disponibile. Restano da verificare la doppia apertura prima di qualunque prompt, la rinomina e il cambio conversazione nella stessa TUI, account Claude diversi dal vivo, copie distinte, bozza e menu aperti, rifiuto in modalità di revisione automatica, sospensione del computer, chiusura completa dell’app e riavvio del coordinatore. La verifica separata di `--approve-for-me` richiede un profilo diverso da quello di sola lettura della prova.

**Vincoli per il primo incremento.** Compare resta manuale. Un messaggio non vale come autorizzazione umana. Nessun ruolo ereditato può rendere valida una vecchia decisione. Nessuna scrittura GitHub, migrazione o pubblicazione. Se manca la prova di identità, bloccare l’invio. Se manca la capacità di risveglio, mostrare la richiesta in attesa con un’azione manuale.
