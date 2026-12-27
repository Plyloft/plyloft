# Connect · verifica dell’integrazione

Base pubblica `v1.181.0` · `180b7785` · macOS arm64 · 18–21 dicembre 2026

**21 dicembre, ore 10:03.** [Identità e decisioni](#identità-e-decisioni-del-21-dicembre).
PPVP 11/11 e collaudo tecnico diretto macOS 9/9. LAB-28–30 con Claude e Codex.
La decisione del titolare e il motivo del rifiuto sono arrivati dopo oltre
31 minuti di attesa. Candidata locale, nessuna pubblicazione.

**21 dicembre.** [Consolidamento notturno](#consolidamento-notturno-del-20-dicembre). PPVP 11/11, collaudo con Claude e Codex 8/8. Il primo carico prolungato ha superato la soglia del tester. Sulla candidata finale ripetizione breve 5/5 e confronti prolungati con Connect spento e acceso 4/4 ciascuno, 1.080 risultati su 1.080. [Bozza delle note](#release-notes-draft-for-review). Candidata locale, nessuna pubblicazione.

**20 dicembre, ore 21:54.** [Secondo ciclo di usabilità](#secondo-ciclo-di-usabilità). PPVP 11/11 e collaudo diretto su Mac 7/7. Verificati la scelta fra copie omonime, il primo collegamento e la navigazione fra messaggi. Nessuna pubblicazione.

**20 dicembre, ore 21:09.** [Matita, Compare e primo utilizzo](#matita-compare-e-primo-utilizzo). Nome conservato dopo il passaggio fra due account Claude e il riavvio. Ultimo collaudo macOS 5/5. Le prove precedenti e i limiti sono riportati sotto. Nessuna pubblicazione.

**20 dicembre, ore 19:49.** [Confronto con Remote](#compatibilità-desktop-e-interruzioni) in copia privata. PPVP 11/11. [Carico nativo](#carico-nativo-su-quindici-shell) con quindici shell, 623 risposte su 623 nella destinazione prevista. Il rapporto tecnico di carico è **fallito sul controllo dei tempi del tester**, con quattro timeout. Nessuna autorizzazione alla pubblicazione.

**20 dicembre, sera.** Sulla stessa [terza build](#20-dicembre--terza-build-e-isolamento-tra-coppie), sedici passi assistiti su sedici. Verificati entrambi i trasferimenti di Claude durante scambi in corso, i menu reali di Codex 0.179.0 e la lettura del collegamento con VoiceOver. [Risultati e limiti](#collaudo-assistito-del-20-dicembre).

**20 dicembre, ore 11:39.** PPVP finale 11/11. La [terza build](#20-dicembre--terza-build-e-isolamento-tra-coppie) ha superato dieci passi nel tester Mac con tre Claude su due account e due Codex. Due prove precedenti hanno verificato l’attesa di mezz’ora e la correzione di Inbox. Risolto un problema di sincronizzazione tra account con 200 ripetizioni riuscite su 200. La [matrice](#matrice-di-riscontro) distingue i controlli superati dalle prove ancora aperte. Candidata di laboratorio, nessuna pubblicazione.

**19 dicembre, ore 21:56.** [Verifiche aggiuntive](#19-dicembre--verifiche-aggiuntive-nel-laboratorio) su macOS con il codice della build già verificata. CI reale verde e condizione sul ramo errata, poi CI e ramo corretti con delega singola. Due coppie Compare, dettatura, rifiuto manuale, cambio workspace e misure con quindici shell. La [matrice](#matrice-di-riscontro) distingue la copertura sul prodotto, sulle CLI e nelle simulazioni. Aperte in particolare la sospensione oltre la scadenza, la lettura VoiceOver e Windows. Solo il repository sintetico ha ricevuto dati su GitHub.

**19 dicembre, ore 20:05.** [Fase 9](#19-dicembre--regressioni-e-misure-per-la-fase-9) in corso. Recupero da un cambio account interrotto e avvisi macOS corretti. Nel laboratorio, PPVP finale 11/11, collaudo di recupero 4/4 e collaudo della build con avvisi 11/11. La [matrice](#matrice-di-riscontro) specifica cosa resta aperto. Nessuna pubblicazione.

**Fase 7, ore 18:08.** [Prerequisiti e resoconti](#19-dicembre--connect-7-prerequisiti-e-resoconti) superati nel laboratorio. PPVP 11/11 alla ripetizione. Il caso con CI positiva reale su GitHub è ancora da verificare. Nessuna pubblicazione.

**Fase 6, ore 16:54.** [Ascolto a tempo di Codex](#19-dicembre--connect-6-ascolto-a-tempo-su-macos) collaudato. PPVP 11/11. Il risveglio a turno chiuso resta escluso.

**Beta delle 16:03.** Beta privata in Connect Lab, PPVP 11/11 alla ripetizione. Verificate la ripresa Codex e la revoca della vecchia associazione. [Prove del pomeriggio](#beta-privata-del-19-dicembre). Implementazione sperimentale, da abilitare per workspace. Prova tecnica su Mac con cinque terminali reali, rilascio sospeso. Verificati anche due account Claude reali e uno scambio nativo in parallelo. Verificato su Mac il risveglio facoltativo di Claude inattiva per un parere richiesto da Codex. La [prova preliminare](CONNECT_PHASE_0.md) ha usato le due CLI reali. Qui sono indicati separatamente i risultati ottenuti sul codice integrato.

## Esito in breve

| Verifica | Esito |
|---|---|
| Primo collaudo tecnico macOS, 07:29–08:24 | 20 passi superati, 0 falliti, 2 non verificabili. Cinque terminali, fino a sei collegamenti. Uscita con ⌘Q, 18 processi figli, zero orfani. |
| Secondo collaudo sulla build corretta, 08:24–08:32 | 6 passi superati. Riavvio, due nuove CLI, pausa, ripresa del controllo, invalidazione della copia manuale e disattivazione. Uscita con ⌘Q, 8 processi figli, zero orfani. |
| Cambio account, 10:18 | 6 passi superati, uno fallito. Riprodotta la scomparsa della nuova sessione dal canvas. |
| Nuova prova del cambio account, 10:41–10:52 | 8 passi superati, nessun fallimento, trascinamento non verificabile. Main → Connect Test → Main, ricollegamento e scambio nativo. Uscita con ⌘Q, 11 processi figli, zero orfani. |
| PPVP Tier 1 dopo la correzione multi-account, ore 10:59 | 11/11. Nessun server di sviluppo attivo. Superati build ordinaria senza ponte di test e avvio in Chrome. Nessun nuovo campo persistito. |
| Avvisi, attese e ripristino, 11:14–11:26 | 9 passi superati, 0 falliti, trascinamento nativo non verificabile. Claude inattiva raggiunta, decisione monouso e ritorno a Main verificati. Uscita con ⌘Q, 8 processi figli, zero orfani. |
| PPVP Tier 1 sulla build con i quattro interventi, ore 11:35 | 11/11. Interfaccia su 392 file, 4.711 test superati e un fallimento atteso dalla suite. Build senza ponte di test e avvio Chrome superati. Resta l’avviso del simulatore per `cli_seen_take` descritto sotto. |
| Attesa lunga con avviso, 11:48–12:23 | 7 passi superati, uno fallito sul canvas. D ha concluso in 30m 30s. Uscita con ⌘Q, 19 processi figli, zero orfani. |
| Ricezione e cambiamento di conversazione, 12:24–12:38 | 4 passi superati, 2 falliti. Contrasto insufficiente e collegamento ancora visibile dopo `/new`. Uscita tramite ponte del tester, 9 figli e zero orfani. |
| Canvas e revoca anticipata, 12:41–13:00 | 4 passi superati, un difetto visivo. Il gesto del titolare ha selezionato C ↔ F ma la linea è sparita al rilascio. Revoca dopo `/new` riuscita. ⌘Q, 9 figli e zero orfani. |
| Bozza e salvataggio, 13:08–13:12 | 6 passi superati, zero falliti. Il titolare ha eseguito il gesto e confermato la linea e il modulo. Due collegamenti salvati, una bozza annullata. ⌘Q, 10 figli e zero orfani. |
| PPVP Tier 1 prima della beta, ore 13:34 | 11/11. Tutta la suite Rust superata. In 392 file dell’interfaccia, 4.726 test superati e un fallimento intenzionale del banco di prova (`src/test/harness.test.tsx`). Build ordinaria senza ponte e avvio Chrome superati. Resta il precedente avviso del simulatore per `cli_seen_take`. |
| Prima prova privata, 14:35–14:50 | Cinque terminali, stop reale e ripresa dell’attesa. Sei passi superati, un difetto nel menu di Claude, un caso non verificabile. 19 figli e zero orfani. |
| Prima correzione, dalle 14:50 | Main → Connect Test → Main nella griglia stretta, note in entrambe le direzioni. Sette passi superati, un ritardo di revoca su `/resume`. 12 figli e zero orfani. |
| Seconda correzione, 15:13–15:23 | Sei passi superati. Selezione di un’altra conversazione Codex, vecchio collegamento rimosso e zero ritiri prima di un altro turno. Otto figli e zero orfani. |
| PPVP Tier 1 sulla seconda beta, ore 16:02 | 11/11. Suite Rust completa, 392 file di test dell’interfaccia con 4.728 test superati e un fallimento intenzionale. Build ordinaria senza ponte di test e avvio in Chrome superati. |
| Primo ascolto Codex, 16:19–16:28 | Due note da Claude e Codex ritirate da D dopo un solo avvio. Terza in coda dopo lo stop. Cinque passi superati, un difetto nel conteggio. 13 figli, zero orfani. |
| Riprova, 16:32–16:39 | Sei passi superati. Durata corretta, richiesta di F2, parere di D2, decisione nel pannello e ritorno a F2. Pausa e ripresa senza riattivare l’ascolto. Dieci figli, zero orfani. |
| PPVP Tier 1 sulla fase 6, ore 16:54 | 11/11. Suite Rust completa, 392 file di test dell’interfaccia con 4.732 test superati e un fallimento intenzionale. Build ordinaria senza ponte di test e avvio in Chrome superati. Resta l’avviso preesistente del simulatore per `cli_seen_take`. Nessun nuovo campo persistito. |
| Fase 7, 17:11–17:19 | Sei passi superati. Parere positivo bloccato per CI non verificata. In uno scambio successivo D ha ricevuto la ripresa e il risultato di F. Dieci figli, zero orfani. |
| PPVP Tier 1 sulla fase 7, ore 18:08 | 11/11 dopo la correzione del solo test di Next Improvement. 392 file, 4.734 test dell’interfaccia superati e un fallimento intenzionale. |
| Progetto di prova | Stesso commit e albero pulito alla fine dei collaudi. Nessun remoto. |

**Prima prova dei 30 minuti, senza avvisi.** D ha atteso A mentre F interagiva separatamente con B e C nella stessa cartella. Prima di avviare il turno di A, D mostrava già 30 minuti e 24 secondi. A ha ritirato la richiesta e dato un parere positivo per la domanda e il commit previsti. D ha concluso il turno in 30 minuti e 40 secondi con `LAB-D-30 approved LAB-ANSWER-30`. F è rimasto fermo. Nessun clic di approvazione alla consegna. A era inattiva e ha avuto bisogno di una richiesta esplicita per leggere la posta. Ripetendo la stessa domanda sullo stesso commit con un nuovo parere favorevole, D si è fermato su *Your decision*. Dopo il rifiuto della persona ha restituito `LAB-D-REPEAT rejected`. La prova lunga è stata eseguita sulla prima build, prima di introdurre gli avvisi facoltativi. La seconda ha avuto una prova breve della revoca con le due CLI reali.

**Prima di passare a un progetto reale.** Il laboratorio ha coperto il cambio di account in entrambe le direzioni, l’attesa di 30 minuti e uno stop breve del Mac in prove distinte. Restano da verificare un avviso bloccato dalla CLI vera, una sostituzione interrotta in un profilo isolato e il ciclo su una futura build di rilascio. Il banco di prova copre i guasti simulati. Alla scadenza, una richiesta aperta non autorizza la ripresa. Il titolare ha scelto di rimanere in Connect Lab.

**Valutazione.** Prova controllata su Mac con monitoraggio delle attese. La versione per Windows non era compresa in questa prova: arriva con la 1.188.0. Per una pubblicazione, scegliere la versione, allineare la tappa del tutorial e sincronizzare la guida del sito. La matrice seguente distingue ciò che è stato verificato dai casi aperti.

## Cosa provare per primo

1. Aprire **Terminals → Connect → Enable Connect here** in un workspace di prova. Tornare alla griglia. Aprire una nuova sessione Claude e una nuova sessione Codex. Le chat già aperte rimangono disponibili con copia manuale.
2. Tenere separate le due schede. Trascinare il **+** sul bordo destro di D fino al centro di A. In alternativa fare clic sul **+** di D, poi sul titolo di A. Il titolo serve anche a spostare la scheda. Verificare che il modulo mostri i due nomi e **Direction**. La linea tratteggiata **Draft** deve seguire la direzione scelta. Con **Cancel** scompare. Solo **Create link** aggiunge un collegamento attivo. Selezionare entrambe le direzioni e indicare il tema. Mantenere la decisione manuale.
3. Chiedere a entrambi gli agenti di elencare i collegamenti con `ply_connect.peers`. In A chiedere di usare `receive` e rispondere con `reply`. In D chiedere di usare `ask` con l’identificativo del destinatario, la domanda e la revisione, restando in attesa. I nomi completi degli strumenti dipendono dal terminale.
4. Controllare la freccia D → A. La ricevuta del trasporto non basta a far ripartire D. Esaminare il parere in **Messages**, poi approvare o rifiutare. Un parere contrario chiude la richiesta. Un consenso di coordinamento non autorizza comandi, pubblicazioni o migrazioni.
5. Selezionare **Focus pair**, tornare al canvas e ripetere in griglia. Per la prova multi-account, usare **Continue on** mentre una richiesta è aperta. Verificare che la sessione sostitutiva non erediti collegamenti, pareri o deleghe. Terminare la configurazione della CLI. Verificare la nuova identità tramite `peers` se necessario. Controllare l’anteprima e scegliere **Restore links** o **Dismiss**. Il ripristino lascia la decisione manuale e gli avvisi spenti.
6. Per una prova delegata, usare un solo destinatario, entrambi verificati. La domanda deve coincidere con il tema e la revisione con l’identificativo completo del commit corrente della copia del richiedente. La delega si consuma con la prima richiesta corrispondente salvo scelta esplicita di tre richieste. La scadenza comune è di 35 minuti dalla creazione. Verificare che la quarta richiesta torni alla persona e che la presa in carico annulli le deleghe residue. Con più destinatari il consenso finale rimane alla persona.
7. Per provare l’avviso nativo configurare A perché al ricevimento di un avviso Connect usi `pickup` per quella richiesta e risponda con `reply` dopo la verifica. Sul collegamento verificato nei due sensi attivare separatamente **Wake Claude for reviews**. A riposo, far chiedere a D un parere ad A. Controllare il ritiro, il parere e la decisione. Una semplice nota non avvia un turno.
8. Per ricevere in Codex, selezionare la scheda nella vista **Links** e scegliere **Prepare timed listening**. Copiare le istruzioni nel prompt libero della stessa conversazione e inviarle una volta. Controllare che compaia **Listening now**. Inviare una nota da un mittente indicato nel pannello e verificare sia la ricevuta sia il ritorno in ascolto. **Stop timed listening** interrompe l’attesa.
9. **Pause all** annulla gli scambi aperti e revoca le deleghe. **Turn off** elimina la cronologia in memoria e i collegamenti. Le chat restano aperte. Le CLI possono conservare la propria cronologia.

## Confini del comportamento

- Strumenti sperimentali nei nuovi terminali compatibili su macOS con Claude Code 2.1.353 e Codex 0.178.0 o 0.179.0 in modalità incorporata. Dalla 1.188.0 anche su Windows, dopo una prova confermata dalla persona, tranne Codex avviato da Node e WSL. Dalla versione successiva alla 1.189.0 anche Codex installato con npm, che parte da Node, e il risveglio di una chat ferma: su Windows sono provati Claude Code 2.1.358 e Codex 0.180.0. Per versioni sconosciute, sessioni già aperte e avvii non compatibili resta disponibile il percorso manuale. Nessuna modifica alle impostazioni MCP globali, a Knowledge o alla messaggistica nativa di Claude.
- Su Mac il risveglio facoltativo usa il canale nativo di Claude, con un massimo di sei avvisi in 35 minuti per attivazione. Vale per nuove richieste di parere Codex → Claude. Può consumare l’abbonamento. L’avviso contiene il riferimento alla richiesta. Le [regole di ricezione di Claude](https://code.claude.com/docs/en/cross-session-messaging) possono ritardarlo o impedirlo. Negli altri casi serve un turno disponibile o una chiamata di ricezione aperta. Una richiesta aperta attende fino a 35 minuti. L’attesa è cooperativa. Claude può spostare lo strumento in background. Nessun blocco impedisce materialmente a un agente di lavorare fuori dal protocollo.
- Codex può rimettersi in ascolto per un massimo di sei recapiti o 35 minuti dalla preparazione. Consuma l’abbonamento. Una chat in attesa di avvio, tra due chiamate o con il turno terminato non garantisce il ritiro. I messaggi restano visibili in coda fino a ritiro, scadenza o annullamento.
- Griglia e canvas distinguono entrata e uscita, nota in coda, attesa del ritiro, parere, decisione umana e ricevuta. I tempi decorrono dalla creazione dello scambio. Dopo dieci minuti si evidenzia l’attesa più vecchia. Le domande rilevate nel terminale si aprono in Focus. Le domande scritte in prosa libera possono sfuggire. Per un identificativo completo il ponte verifica il commit del richiedente prima della consegna. Il controllo non certifica le modifiche locali, lo stato della CI o l’autore di un commit. Non è stato aggiunto un osservatore di CI, push o migrazioni.
- Una singola richiesta può selezionare fino a 16 destinatari. Il limite è di 100 scambi per workspace nella memoria del processo. Nessuna riproduzione dopo il riavvio. Le comunicazioni manuali possono duplicare un messaggio se lo si incolla e si lascia la stessa richiesta in coda.
- Una conferma di trasporto indica che il ponte ha scritto la risposta sul proprio canale verso la CLI. Non attesta la lettura del modello. Una conferma persa non avvia un reinvio. Le risposte trascritte da una persona hanno provenienza distinta. Il contenuto delle chat non viene usato come istruzione di sistema.
- L’identità è legata a workspace, lancio, processo, provider e conversazione. Claude usa il file di sessione del relativo account. Codex fornisce l’identificativo a ogni chiamata. Su Codex 0.178.0 la schermata iniziale dopo `/new` e la selezione con Invio nel menu riconosciuto di `/resume` anticipano la revoca. Con altri formati o modalità di selezione il cambio di conversazione può sfuggire fino alla prossima chiamata. Un nuovo invio nel terminale del richiedente durante l’attesa o del revisore dopo il parere può annullare la richiesta. Durante una sostituzione fallita il vecchio terminale può restare fuori dal canvas fino alla riapertura.
- I controlli locali non sono una barriera contro processi ostili dello stesso utente. Il canale non dispone di funzioni per digitare in terminali, approvare strumenti, cambiare account o scrivere su GitHub. I prerequisiti attivati dalla persona prevedono letture mirate. I permessi concessi direttamente a un agente continuano a valere indipendentemente da Connect.

## Matrice di riscontro

| Prova | Evidenza | Resta da verificare |
|---|---|---|
| T01, T03, T05 | Due Codex nella stessa cartella, richieste contemporanee diverse. Revisione positiva 1/2 insufficiente, 2/2 più approvazione umana, veto e annullamento isolato. Primo invio a F2 prima di D2 con entrambi i Codex già aperti. Prova lunga descritta sotto. Quattro richieste identiche ma distinte, tre delegate e quarta manuale. Duplicati rifiutati sul ponte firmato con client sintetici. Doppione a ordine inverso respinto anche nel tester. Due richieste uguali su coppie diverse concluse separatamente con annullamento e rifiuto. Su Codex 0.179.0 due pareri reali e ripresa una volta dopo mezz’ora. In laboratorio 2.880 sequenze con cinque sessioni simulate, decisioni concorrenti su due thread | Riconsegna indotta in una CLI interattiva |
| T02, T07 | Configurazione MCP preesistente conservata nei test. Messaggi nativi A e B durante un’attesa reale di D. Compare blocca un destinatario occupato e uno con una bozza reale, rimasta intatta tornando dal canvas. Due coppie, modifica, nota e dettatura dal vivo. Bozze conservate dopo altro turno e cambio workspace, anche spegnendo Connect con cinque sessioni | Selezione parziale e gestione di una nuova risposta al clic di inoltro coperte solo con terminali simulati |
| T04, T06, T08 | Revoca, scadenza, dissenso, revisione e tema vincolati. Chiusura e nuova sessione, pausa e cambio con `/clear` e `/new` su Mac. Continue on con due account reali durante una richiesta. Scelta in `/resume` in Focus su Codex 0.178.0. Ritiri isolati su due account Claude reali con due Codex. Interruzione dopo il menu di copia e ritorno effettivo a Main con contesto conservato, zero collegamenti ripristinati. Tre Claude su due account sulla terza build, con trasferimento nei due sensi e quattro processi invariati. Revoca con `/new` e `/resume` su Codex 0.179.0 e riconnessione esplicita | Altri formati del menu e riavvio figlio Windows |
| T09, T10, T14 | Nessun invio al terminale da Connect. Richieste circolari, falsi destinatari, mancata conferma e risposte tardive testati. Fiducia e rifiuto manuale del titolare. Revisione automatica nella CLI separata. La riapertura normale conserva una sola istanza. Arresto improvviso del ponte firmato verificato con client sintetici | Restano la revisione automatica con una sessione collegata e l’interruzione forzata in una CLI reale. Due finestre principali non previste |
| T11, T12, T15 | Chrome isolato con 5, 10 e 15 sessioni simulate. Cinque terminali effettivi su Mac, canvas, selezione, zoom, modalità compatta e Focus. Trascinamento nativo del titolare con tre terminali. Stop reale di circa 74 secondi durante un’attesa e misure brevi di memoria. Xterm con WebGL in Chrome e WebKit isolati, tastiera e nomi accessibili in Chrome. Promemoria macOS, Inbox, ridimensionamento delle PTY e bozza durante Focus nel tester corretto. VoiceOver identifica le due chat, direzione, selezione e focus. Quindici shell reali per oltre 40 minuti, 623 risposte verificate. Quattro timeout del tester | Misurati RSS parziale e tempi via ponte su 5, 10 e 15 shell. Latenza e 40 minuti di carico misurati in Chrome su terminali simulati. Sul Mac 19 campioni di memoria e CPU durante l’attesa con quattro CLI. Restano i tempi del tester in secondo piano, la misura completa con WebKit, il carico con quindici agenti, la sospensione oltre la scadenza e Windows |
| T13 | Nessuna nuova funzione di pubblicazione. Controllo locale del commit, CI su revisione diversa e selettori GitHub simulati. Due Codex e GitHub veri, blocco con ramo diverso e ripresa con due requisiti verificati. Interazione con Ship simulata e rimozione fisica di un worktree temporaneo tra due verifiche del commit | Ship attivo sul servizio esterno. Nessun merge autorizzato |

## Procedura ripetibile

Dalla radice della copia di sviluppo, dopo la build di prova, su Mac.

```sh
npx vitest run --maxWorkers=3
./scripts/ppvp.sh
CARGO_TARGET_DIR="$PWD/src-tauri/target" scripts/app-tester/build-app.sh
cd src-tauri
cargo test --offline --locked -p ply-mcp
PLY_CONNECT_TEST_SIDECAR="$PWD/target/debug/bundle/macos/Plyloft Test.app/Contents/MacOS/ply-mcp" \
  cargo test --offline --locked --lib connect:: -- --include-ignored
```

Il test di processo usa esclusivamente dati sintetici e richiede socket Unix locali. Non usa un abbonamento. Il controllo dei processi di prova non sostituisce l’uscita completa dell’app.

## Walkthrough nativo

**Aggiornamento del 19 dicembre, mattina.** PPVP Tier 1 superato, 11 controlli su 11. La prova del rifiuto npm ora usa una directory temporanea, con gli stessi controlli su cartella e versione. I 14 test mirati di Setup sono passati. Nessun aggiornamento reale di Claude. L’esito precedente di 10/11 resta nel registro per ricostruire il problema.

Il titolare ha autorizzato due identità di firma locali distinte e ha scelto di guidare il tester MCP direttamente da Codex. L’app, il suo eseguibile MCP e l’helper hanno superato la verifica della firma. Il tester ha superato 82 test. Prova tecnica su macOS con `com.mbadv.ply.test`, senza login Plyloft. Per il rilascio rimane aperta la convalida completa, distinta dalla prova tecnica. Parallels non disponibile.

### Sessioni reali nel profilo di prova

Il titolare ha confermato le due richieste di fiducia. Ho usato esclusivamente il progetto sintetico Connect Lab, tre Claude Code 2.1.353 e due Codex 0.178.0 nella stessa cartella. Ho avviato anche una chat Claude sostitutiva dopo averne chiusa una. Le azioni della persona nel test, come Approve o Reject, sono state simulate dal tester sui soli pareri fittizi. Nessun permesso operativo assegnato da Connect.

| Prova | Risultato osservato |
|---|---|
| Prime due chat | A e D conservano i processi passando al canvas e a Focus con Compare aperto. La delega resta disabilitata fino alla verifica delle due sessioni. |
| Decisione manuale | D rimane in attesa dopo la risposta di A. Dopo Approve riceve `LAB-D-1 approved LAB-ANSWER-1`. |
| Cinque chat e sei collegamenti | A collegata alle altre quattro, F anche a B e C. I tre nuovi terminali partono senza collegamenti. Richieste parallele da D e F distinte. |
| Più pareri | F attende B e C. Approve disabilitato con 1/2, disponibile con 2/2. F riceve entrambi i pareri dopo la decisione. Un successivo veto di C produce `rejected`. |
| Pausa e chiusura | Pausa del collegamento F–C e chiusura di B in una successiva richiesta F–B producono ciascuna `cancelled` solo per F. D rimane in attesa di A. |
| Attesa prima dell’arrivo | Il sostituto B2 rileva zero collegamenti e apre `receive`. Dopo un nuovo collegamento riceve la richiesta di F e invia un parere favorevole senza altri interventi. Il rifiuto dal pannello prevale. F riceve `LAB-F-LISTEN rejected`. |
| Cambio di conversazione | Dopo `/clear` il collegamento può restare visibile fino al controllo della sessione. Al primo nuovo turno la richiesta di F risulta annullata. Il nuovo Claude ottiene `Connect connection lost; delivery is uncertain` chiedendo i contatti. Occorre riaprire un terminale e ricollegarlo. Il messaggio generico non spiega il rimedio. |
| Compare e bozza | Bloccati i passaggi verso D occupato e verso C con testo nel prompt. Bozza invariata dopo il ritorno in griglia. Nessun passaggio eseguito. |
| Account nelle prove delle 07:29 e 08:24 | Disponibile solo Main. Il test automatico passa da Main a Work mentre una richiesta è aperta, sostituisce la PTY e verifica che la nuova sessione non erediti collegamenti e che Codex rimanga montato. Per le prove successive con due accessi reali vedere sotto. |
| Mouse e immagini | I controlli e i connettori a due clic funzionano attraverso il tester DOM. L’helper ha rifiutato il trascinamento per una finestra sovrapposta. Registrazione schermo non disponibile al controllo dei permessi. Nessuna prova per immagini sul Mac. |

### Correzioni dopo la prima prova interattiva

- Corretto il singolare nei conteggi. La griglia distingue i collegamenti sospesi da quelli utilizzabili e il pannello non attribuisce alla persona decisioni già chiuse.
- Rimane lo storico del parere, ma l’azione di copia viene revocata in caso di pausa, rimozione, sostituzione del collegamento, scadenza o nuovo incarico. Al clic il backend controlla di nuovo versione e validità. Non è possibile ritirare testo già copiato negli appunti.
- Riprendere il controllo durante la verifica di una risposta poteva chiudere la richiesta con un errore. Un test riproduce il passaggio esatto. Ora il richiedente continua ad attendere sulla stessa richiesta, senza rinnovare la scadenza, e riceve il rifiuto scelto dalla persona.
- Dopo le modifiche sono passati i 16 test dei componenti Connect e i 17 test Rust di Connect, compreso lo scambio con processi distinti del componente incluso nella nuova build firmata. Le prove con le cinque chat riguardano la build iniziale del mattino.

### Riscontro sulla build corretta

- Al nuovo avvio il profilo proponeva di riaprire le cinque sessioni precedenti. Nessuna era in esecuzione. Connect spento, zero sessioni e zero collegamenti. Due nuove CLI hanno iniziato senza collegamenti.
- Un solo collegamento si legge come *1 link*. In pausa entrambi i nodi e le due intestazioni in griglia mostrano *Links paused*. Alla ripresa tornano disponibili.
- Ho premuto *Take over decision* prima della risposta di Claude. Codex ha atteso il responso umano anche dopo il parere favorevole. Dopo *Reject* ha indicato `LAB-D-FINAL rejected`. Nessun invito a decidere sullo scambio concluso. Il caso di simultaneità durante la verifica è coperto separatamente dal test Rust.
- Su una richiesta manuale ho registrato come tale un parere sintetico. *Copy decision* era disponibile dopo l’approvazione. Dopo pausa e riattivazione rimaneva il verdetto storico, senza l’azione di copia. Non ho scritto negli appunti.
- *Clear and turn off* ha lasciato entrambe le sessioni attive con i rispettivi PID e ha azzerato i collegamenti. Nessun processo figlio o WebView rimasto dopo ⌘Q.

**Avviso del test di avvio.** Anche nell’ultima esecuzione PPVP ha segnalato un errore non bloccante in `cli seen`. Il simulatore in `scripts/runtime-smoke.mjs` restituisce `null` per `cli_seen_take`, mentre la finestra scorre una lista. Ripetendo sullo stesso bundle il solo controllo Chrome con `[]` per quel comando in memoria, nessun errore dopo tre secondi. Il simulatore del progetto rimane invariato.

## Cambio account con due accessi Claude reali

Profilo isolato di Plyloft Test. Main predefinito e Connect Test aggiunto dal titolare con il normale accesso Claude. Nessuna importazione di credenziali dall’app installata. Il tester non ha risposto ai pannelli di inizializzazione delle CLI.

**Prima prova, ore 10:18.** Sei passi superati e uno fallito. Durante una richiesta delegata di Codex, la chat su Main passa a Connect Test e ricorda il marcatore sintetico. Codex riceve `cancelled` e vede zero collegamenti. Claude sparisce però dal canvas e `peers` fallisce. La ripresa può generare una copia della conversazione con identificativo proprio. La prima lettura del titolo o la prima chiamata a Connect potevano scambiarla per un cambio successivo di conversazione.

**Correzione e test.** Solo alla ripresa esplicita, il primo identificativo Claude osservato per quel processo e account può identificare la copia. I collegamenti provvisori non passano alla copia. Le variazioni successive invalidano la sessione. Il test di regressione ha fallito prima della modifica. Dopo la correzione sono passati 95 test mirati di Connect e Continue on, poi 20 di Connect inclusa la prova con gli eseguibili firmati. I due gruppi si sovrappongono. I casi coprono i due ordini di osservazione, il controllo dell’account e il rifiuto di un’ulteriore conversazione.

**Nuova prova, avvio alle 10:41.** Con una delega aperta per il commit esatto del progetto sintetico, A passa da Main a Connect Test. D riceve `LAB-D-SWITCH cancelled`. A ricorda `COBALTO-895` dalla conversazione originale e ottiene zero collegamenti da `peers`. Il canvas mostra due sessioni disponibili, zero collegamenti, zero messaggi aperti e la richiesta annullata nello storico. Ho collegato di nuovo D e A, lasciando la decisione alla persona.

**Messaggi nativi mentre D aspetta.** Nella stessa build, A e una nuova B usano entrambe Connect Test. Verificati soltanto gli indirizzi dei due processi di prova. B invia `LAB-NATIVE-PING-57` tramite SendMessage. A, tornata a riposo e istruita in precedenza, riceve il messaggio nativo e B riceve `LAB-NATIVE-PONG-57`. In Connect rimane una sola richiesta aperta, B non ha collegamenti e D attende ancora. Dopo un turno esplicito di ricezione A dà il parere favorevole `LAB-SECOND-YES`. Il pannello mostra *1 of 1 opinion · Your decision*. Solo dopo il clic su *Approve* D restituisce `LAB-D-NEW approved` in 2 minuti e 4 secondi. Questo caso copre la coesistenza dei canali con due Claude sullo stesso account. La riattivazione osservata è opera del canale nativo di Claude.

**Ritorno a Main.** Durante una seconda attesa sul collegamento manuale, A torna a Main e D riceve `LAB-D-RETURN cancelled`. Claude chiede conferma esplicita della copia al titolare. A ricorda sia `COBALTO-895` sia il parere scritto sul secondo account, e `peers` restituisce zero collegamenti. B rimane sul secondo account. I processi di D e B sono rimasti gli stessi per tutta la loro durata. Il canvas mostra tre sessioni, zero collegamenti e nessun messaggio aperto. Lo storico distingue le due richieste annullate da quella approvata. Il tester ha rifiutato il trascinamento per la finestra Screenshot sovrapposta. Uscita con ⌘Q senza orfani né WebView residue. Albero sintetico pulito, stesso commit, zero remoti.

## Nuova build con avvisi e ripristino, ore 11:14–11:26

Prova tecnica in Connect Lab con un Claude e un Codex reali. Il titolare ha gestito la conferma della copia. Il tester ha operato sui soli scambi sintetici.

- **Claude inattiva.** A aveva ricevuto istruzioni su come gestire il prossimo avviso e aveva chiuso il turno. Dopo aver attivato sia una delega puntuale sia gli avvisi, ho chiesto solo a D di inviare la domanda. A ha ricevuto il messaggio nativo di `@Plyloft-Connect`, ritirato la richiesta e dato il parere. D ha concluso con `LAB-AUTO-D approved` in 15 secondi. Cinque avvisi residui.
- **Stessa domanda, stesso commit.** In griglia e sul canvas si sono visti *pickup* a 4 secondi, *review* a 9 e *Your decision* a 17. Il consenso di A è rimasto in attesa della persona. Dopo *Reject*, D ha restituito `LAB-MANUAL-D rejected`. La delega era stata consumata.
- **Domanda nel terminale.** Una nota in coda indicava *In* e *Out* con il tempo trascorso. Al cambio da Connect Test a Main la nota è stata annullata. Il canvas ha mostrato due sessioni e zero collegamenti. *Finish Claude setup* ha portato in Focus la richiesta di conferma della copia, senza rispondere. Il ripristino era disabilitato.
- **Ripristino.** Dopo la conferma, A ha ricordato il marcatore sintetico e `peers` ha restituito zero collegamenti. Il controllo della nuova identità ha sbloccato l’anteprima di direzione e tema. Dopo il clic è tornato un solo collegamento, con zero richieste aperte, decisione manuale e avvisi spenti. Una nuova domanda di D è rimasta in attesa del ritiro per oltre 2 minuti e 30 secondi. L’annullamento ha restituito `LAB-SAFE-D cancelled`.
- **Uscita.** Il tester ha rifiutato il gesto del mouse per la finestra Screenshot sovrapposta. Alla chiusura con ⌘Q, otto figli, zero orfani e nessuna WebView residua. Il progetto sintetico è rimasto pulito, sullo stesso commit e senza remoti.

## Consolidamento del 19 dicembre

**Cinque CLI con avvisi, build precedente alla correzione del canvas.** Nello stesso workspace isolato, D ha chiesto ad A il parere delegato per `CYCLE-LONG` sul commit preciso. Claude ha visto l’avviso con il solo identificativo e, come richiesto, ha rimandato il ritiro. Nel frattempo F era già in ricezione. Ha risposto alla richiesta di B e ho confermato il parere dal pannello. Poi F ha chiesto un parere a C. La pausa del collegamento F ↔ C ha annullato soltanto quest’ultima richiesta. Dopo dieci minuti sia la griglia sia il canvas hanno evidenziato l’attesa di D. A 30m 4s restava da ritirare. Su mia istruzione A l’ha ritirata e ha risposto. D ha restituito `approved LONG-YES` in 30m 30s senza un ulteriore clic. Nessuna richiesta aperta, cinque chat libere. La prova copre il ritiro ritardato dopo la consegna dell’avviso. Non copre una notifica bloccata dalla CLI o la sospensione del Mac.

**Segnalazione del titolare.** Trascinando il titolo di una scheda sopra un’altra, il pulsante **+** di quella inferiore restava visibile. In Chrome la prova riproduceva il problema in entrambi gli ordini con 5, 10 e 15 sessioni. In tre casi su sei il gesto poteva proporre la destinazione sbagliata. Dopo la correzione la scheda spostata sale in primo piano e contiene il proprio pulsante. Sei prove su sei hanno selezionato la scheda visibile, senza lasciare un altro collegamento in preparazione. Il test di regressione comprende il clic generato al rilascio, il doppio clic, il puntatore fuori dalla finestra e la tastiera. Ripetendo le sei combinazioni anche in una WKWebView isolata sul Mac, tutte hanno mostrato la coppia corretta e zero pulsanti rimasti premuti. Per WebKit ho simulato gli eventi del puntatore e la loro consegna allo stesso elemento. Questa prova verifica il disegno e la scelta della destinazione senza usare il mouse di sistema.

**Ricezione Codex.** Nelle prove locali il canale di accodamento usato per coordinare la chat Remote non offre le stesse garanzie per una CLI interattiva che detiene già la sua conversazione. Rimane escluso l’invio automatico di testo al terminale. `Listening` indica una chiamata di ricezione verificata in attesa di un singolo messaggio. La disponibilità degli strumenti da sola non basta. Dopo il ritiro serve una nuova chiamata per ricevere il messaggio successivo. Un avviso nativo a Claude non parte per una richiesta già in consegna. Per Remote il Mac rimane responsabile di identità, versione e decisioni. Nessun comando mobile aggiunto.

**Due note reali, ore 12:24.** Con due Claude e un Codex, la selezione del **+** di B e del titolo di F ha aperto il modulo per la coppia giusta. F ha attivato `receive`. Griglia, canvas e pannello hanno mostrato **Listening**. Alla prima nota F ha risposto `FINAL-F-HEARD` dopo 32 secondi e l’indicazione è sparita. La seconda nota è rimasta in coda con età e direzione in entrambe le chat. In **Messages** il comando per aprire F ha mostrato il terminale originale con il prompt vuoto, ancora zero ricevute.

**Contrasto.** Nella build firmata lo stile standard dei pulsanti veniva caricato dopo il foglio del canvas. Il controllo appariva trasparente, con bordo da un pixel al 18% di opacità. Una freccia gli passava sotto. Il nuovo controllo è un cerchio opaco di 32 pixel con bordo da due pixel e simbolo più marcato. I punti di arrivo e partenza delle frecce lasciano libero il centro del bordo destro. La prima verifica completa ha restituito 10/11 perché il riempimento al passaggio del mouse introduceva un altro pulsante primario. Sostituito il riempimento con un anello esterno. Il controllo `onePrimary` è passato senza deroghe. La seconda esecuzione ha segnalato un indice numerico di sovrapposizione. Ora la scheda in movimento usa il livello previsto dal progetto e solo al rilascio cambia l’ordine degli elementi, così il trascinamento mantiene la cattura del puntatore. Il controllo `zScale` è passato senza deroghe.

**Codex 0.178.0 in Focus.** Dopo `/new` il titolare ha scelto la cartella di lavoro corrente. Il nuovo prompt era visibile mentre la precedente nota era ancora in attesa. In seguito il collegamento è apparso in pausa, la nota annullata con zero ritiri. Una chiamata a `peers` non ha restituito interlocutori. Il rilevatore usato da Compare non riconosceva la riga `Local  ⌃x b cycle` tra logo e prompt. Il test di regressione ha riprodotto il problema. Aggiunto il riconoscimento di una sola riga in quella posizione e del marcatore di durata della versione corrente. Verificati anche la bozza, il menu numerato, il testo inatteso e il ritorno alla schermata iniziale. Il segnale serve solo a revocare la vecchia associazione. Un prompt libero non attesta l’identità della nuova conversazione. Le verifiche di Compare per l’invio restano necessarie.

**Nuova prova delle 12:41.** Nel CSS della build corretta, nei temi chiaro e scuro, il contorno è circolare, opaco e visibile anche al passaggio del mouse. Il titolare conferma che il **+** di B scompare sotto C. Il trascinamento reale dal **+** di C fino a F ha aperto il modulo **Lab C ↔ Lab F**, con direzione e argomento. Il contatore è rimasto a un collegamento. Il titolare si aspettava di vedere una linea fra C e F anche prima di salvare. Nella stessa build, F ha eseguito `peers` e B ha inviato `NOTE-BEFORE-NEW`. Dopo `/new` in Focus e la scelta della cartella corrente da parte del titolare, il nuovo prompt ha mostrato la riga della modalità locale. Prima di digitare altro erano già visibili **Codex changed**, due sessioni nella mappa, zero collegamenti, zero messaggi aperti. Nota annullata con zero ritiri. I tre terminali erano ancora aperti.

**Anteprima del collegamento.** Prima della modifica il test non trovava alcuna linea di bozza. Sono poi passati 31 test mirati di griglia, mappa e pannello. In Chrome, con lo stile compilato, ho spostato C sopra il pulsante di B, poi trascinato dal pulsante di C a F. Con entrambi i temi il tratteggio è rimasto visibile con **Draft** al centro. La direzione ha seguito la scelta nel modulo. L’annullamento ha lasciato il solo collegamento B ↔ F. La bozza resta locale e non partecipa al conteggio dei collegamenti, alle catene di attesa o al trasporto.

**Ripetizione con lo stile finale.** In entrambi i temi Chrome ha mantenuto il focus alla selezione da tastiera e ha aperto anche con Invio la bozza C ↔ F. Ripetendo le sovrapposizioni con 5, 10 e 15 sessioni nei due ordini, tutte e sei le prove in Chrome e tutte e sei in WebKit con eventi simulati hanno scelto la scheda in primo piano e lasciato zero connettori premuti.

**Plyloft Test, ore 13:08.** Nella build firmata con il nuovo ordine di sovrapposizione, due Claude e un Codex aperti in Connect Lab. Dopo il salvataggio del primo collegamento B ↔ F, il titolare ha trascinato dal **+** di C al centro di F. Conferma visiva della linea e del modulo. Il tester ha letto **Draft link Lab C ↔ Lab F**, direzione bidirezionale, un solo collegamento attivo. Dopo **Create link** sono rimasti due collegamenti distinti sul canvas e la griglia ha mostrato due collegamenti su Lab F. Tornando alla mappa e annullando la proposta B ↔ C i due collegamenti iniziali sono rimasti intatti. Stesse tre CLI, nessun invio al prompt. Collaudo tecnico diretto da Codex, con il titolare per il mouse. Questa prova grafica non ripete gli scambi di 30 minuti né i passaggi tra account.

**Cambio account fallito.** Le prove con errori simulati distinguono il rifiuto prima del distacco, la disconnessione con Connect acceso o spento, l’errore nella condivisione delle conversazioni, la ripresa interrotta e l’uscita anticipata della nuova sessione. Le prove verificano anche la rinuncia alle anteprime tardive. Un timeout durante la chiusura richiede di controllare la sessione originale anche in assenza di anteprima. I test usano l’interfaccia con risposte simulate del backend. Il passaggio reale fra i due account riuscito nelle prove precedenti copre un percorso diverso.

## Misure sul canvas

Chrome in modalità headless, componenti effettivi della vista, terminali e IPC simulati. Per ogni dimensione ho eseguito 48 cicli di zoom, adattamento, modalità compatta, Focus su una sessione e ritorno al canvas. Ho misurato l’heap JavaScript dopo la raccolta esplicita ai cicli 12, 24, 36 e 48. Il numero di nodi DOM e di gestori di eventi è rimasto costante tra le quattro misure. Nessun errore di pagina.

| Sessioni | Collegamenti | Heap JavaScript in KiB | Nodi DOM | Gestori |
|---|---|---|---|---|
| 5 | 4 | 3307 → 3373 → 3417 → 3443 | 560 | 190 |
| 10 | 9 | 3515 → 3580 → 3624 → 3636 | 905 | 220 |
| 15 | 14 | 3676 → 3776 → 3798 → 3821 | 1250 | 250 |

La crescita tra prima e ultima misura è di 121–145 KiB. Quattro campioni non dimostrano un limite a regime. Restano da misurare WebKit, xterm, contesti WebGL e ridimensionamenti delle PTY. In una seconda prova a ogni dimensione ho spostato un nodo, trascinato il suo connettore su un altro nodo e verificato l’apertura del modulo per il collegamento.

Sulla build con avvisi ho ripetuto in Chrome il trascinamento dei nodi e dei collegamenti, lo zoom e Focus con 5, 10 e 15 sessioni simulate e rispettivamente 4, 9 e 14 collegamenti. Il modulo di creazione si è aperto in tutti e tre i casi.

## Risultati mirati

- Consolidamento successivo, 98 test mirati dell’interfaccia in sette file, inclusi i due casi riprodotti prima della correzione finale. Controllo grafico stretto superato per griglia, pannello e canvas. Sulla nuova build firmata sono passati tutti i 29 test Rust di Connect, compresi quelli con processi reali.
- Blocco avvisi e ripristino, 40 test mirati dell’interfaccia in sei file, 102 test Rust, 9 del protocollo MCP e 27 test Connect con il componente firmato, inclusa la prova di processo esclusa dalla suite ordinaria. I gruppi si sovrappongono. Superati anche i tre test della cattura della build di prova.

- Esecuzione delle 10:59 dopo la correzione multi-account, 389 file di test dell’interfaccia, 4.687 test superati e un fallimento atteso dalla suite. Tutti gli 11 controlli PPVP Tier 1 superati, compresa la verifica della build ordinaria senza ponte di test. Non è stato aggiunto alcun campo persistente.

- Suite frontend completa prima degli ultimi ritocchi al pannello, 389 file superati, 4.686 test passati e un fallimento atteso dalla suite. Nella prima esecuzione sono emerse tre aspettative della barra precedente, l’importazione diretta delle icone e una verifica di Undo che è passata alla ripetizione senza modifiche a Undo. I nuovi componenti passano le regole grafiche strette. Nessuna eccezione aggiunta.
- Backend, 228 verifiche mirate di account, sessioni, Compare e avvio prima e dopo l’integrazione iniziale. Altri 87 test su Continue on, chiusura e coordinamento superati durante le correzioni. I gruppi si sovrappongono.
- 20 test del componente `ply-mcp` superati. Nella prima build, 14 test di Connect superati anche usando l’eseguibile incluso in Plyloft Test. La prova avvia tre processi figli in sessioni Unix distinte. Controlla anche l’assenza di comunicazione al terzo prima di includerlo, il rifiuto della seconda risposta, la decisione manuale dopo due pareri, la revoca dopo nuovo input, la disconnessione e il rifiuto tardivo.
- Compilazione di **Plyloft Test.app**, arm64, identificatore `com.mbadv.ply.test`, firma ad hoc nella prima prova, poi firma locale di sviluppo. Verificati i tre test della cattura previsti dalla build. Nessuna installazione o pubblicazione.
- L’helper di rete del profilo temporaneo di Chrome è rimasto attivo dopo la prova di carico. Dopo averne controllato il profilo l’ho terminato. Il processo di prova si è chiuso con esito positivo. La prova non avviava il prodotto nativo.

Per l’esito di PPVP e la decisione sul rilascio vedere il [registro di lavoro](CONNECT.md).

## Beta privata del 19 dicembre

**Perimetro.** Il titolare ha scelto di rimanere in Connect Lab. Nessun progetto reale. Tester tecnico pilotato direttamente da Codex con il titolare per le scelte delle CLI e lo stop. Le build sono firmate per sviluppo, identità separata `com.mbadv.ply.test`, profilo dedicato e versione interna 1.181.0. Nessun account o permesso di sistema aggiunto. Non è stato eseguito il collaudo formale con un agente Claude esterno.

**Prima prova, ore 14:35–14:50.** Tre Claude e due Codex sulla stessa cartella, D ↔ A, F ↔ B e F ↔ C. Il passaggio di A da Main a Connect Test ha fatto concludere D con `cancelled` e ha conservato i collegamenti di F. Il secondo account ha ricordato il marcatore sintetico e inizialmente vedeva zero collegamenti. Il titolare ha scelto la copia. La CLI ha segnalato che il passaggio tra organizzazioni può richiedere di rileggere il contesto, con possibili costi aggiuntivi in token. Il ripristino esplicito ha riportato i collegamenti da due a tre.

**Difetto riprodotto e corretto.** Con una scheda bassa, Claude mostrava solo *Exit Claude Code* e *↓ Change login*. La voce per la copia diventava visibile solo in Focus. La griglia indicava *Working* mentre la CLI aspettava una decisione. Il test di regressione ha ottenuto `starting` invece di `setup`. L'indicatore ora riconosce le due opzioni adiacenti con freccia di scorrimento solo insieme al titolo, alle righe degli account, al cursore e al piè di pagina del menu. Il rilevatore è locale, non archivia le righe e non modifica il controllo di accesso o di invio. Superati 81 test in quattro file, inclusi prompt normale, azioni estranee, disegni incompleti e vecchio menu sopra il prompt.

**Stop reale.** In attesa del ritiro di BETA-SLEEP, il titolare ha messo il Mac in stop. Il divario fra orologio civile e quello monotono è cambiato di 74,2 secondi. Dopo il risveglio cinque CLI attive, entrata e uscita entrambe a 4m 40s, nessun parere automatico. Su istruzione esplicita A ha ritirato la domanda e risposto una volta. Con un parere su uno il sistema ha atteso la decisione. Dopo il clic di approvazione nel tester, D ha concluso con `approved`. Una sola opinione, zero richieste aperte. Questa è una prova di sospensione breve durante un'attesa, non di consegna di un avviso durante lo stop.

**Menu di ripresa estraneo.** Durante la prima prova il titolare ha aperto in F la selezione di una conversazione di un altro laboratorio. Connect ha mostrato *Check terminal menu*. Nessun invio del tester a F dopo il suo primo turno, nessuna scelta di cartella confermata. Chiusura tramite il ponte con 19 figli e zero orfani. Risultato della prima prova tecnica, sei passi superati, un difetto, un caso non verificabile.

**Otto ore simulate.** Banco di prova Rust isolato con le funzioni del registro, decisioni e avvisi estratte dal codice di questa versione, orologio sostituito, invio dell'avviso e chiusura del trasporto simulati. 240 intervalli da due minuti con cinque agenti e 480 richieste. Ogni intervallo ha incluso una decisione a due pareri con verifica del blocco a un solo voto e una seconda richiesta. Per queste ultime, 48 avvisi non inviabili, 48 senza ritiro, 48 veti e 96 approvazioni manuali. Nessun secondo avviso, nessuna approvazione implicita. Cronologia limitata a 100 elementi, zero richieste rimaste aperte. Altri casi con salto di tempo di 35 minuti meno un millisecondo, 35 minuti esatti, un millisecondo in più, otto ore e un secondo all'indietro. Una decisione ancora da consegnare scade al limite o con tempo retrocesso. Non sono otto ore di CLI reali. Il rifiuto della CLI è simulato all'interfaccia di invio e l'assenza del ritiro è distinta dal fallimento della scrittura.

**Carico del canvas.** Chrome isolato con cinque sessioni simulate, 240 cicli di zoom, adattamento, modalità compatta, Focus e ritorno. Fra i cicli 12 e 240, dopo raccolta esplicita, l'heap JS è passato da 3.736 a 4.245 KiB. 762 nodi e 204 gestori a entrambi gli estremi. Nessun errore di pagina. Il dato non esclude una crescita su periodi maggiori.

**Candidata corretta.** Eseguibile della prova firmata `c656757a1c8d517b59fe0aa7ed494559390d1dac8fcb5441ea6d09be577150a9`, componente ply-mcp `f3d2c44ec644a48a3528f5631e86f55e5063d4cd7df951bf2cdc1b8b55a1b9be`. La correzione riguarda esclusivamente il riconoscimento del menu di Claude. Le prove con lo stop e con le cinque chat precedono questa correzione. La verifica del menu e il ciclo seguente sono stati eseguiti sulla candidata.

**Main → Connect Test → Main.** Nella griglia a cinque terminali, A ↔ D e B ↔ F. D ha chiesto un parere ad A. Il cambio di A ha restituito a D `cancelled` e ha mantenuto B ↔ F. Sia all’andata sia al ritorno la schermata con le sole opzioni *Exit Claude Code* e *↓ Change login* ha prodotto *Claude setup needs you* nella scheda e *1 in terminal* in Connect. *Finish Claude setup* ha aperto in Focus la chat sintetica preannunciata, ripristino disabilitato fino alla verifica. In entrambi i casi il titolare ha scelto personalmente di copiare la conversazione. Il nome CONNECT A · Beta si è conservato. A ha ricordato BETA1-ALBA e ha dichiarato zero collegamenti su entrambi gli account. Solo dopo *Restore links* i collegamenti sono tornati a due. Al primo passaggio il tester ha segnalato un timeout mentre il testo era già nel prompt. Ho atteso e ricontrollato l'esito, senza ritentare l'invio. Al ritorno su Main, D ha visto BETA-ACCOUNT senza deleghe. Scambio di due note in direzioni opposte, entrambe in coda, con età del messaggio più vecchio.

**Risorse nelle due prove con cinque CLI.** Campioni a intervalli di dieci secondi circa, limitati ai momenti con cinque CLI nel processo di prova. RSS in MiB. La somma dei figli può contare più volte memoria condivisa e non include i servizi WebKit esterni all’albero dei processi. Manca una misura equivalente con Connect spento.

| Prova | Campioni e intervallo | App, mediana / massimo | Figli, mediana / massimo | CPU mediana app / figli |
|---|---|---|---|---|
| Con lo stop | 73 in 800 s | 182,6 / 184,7 | 1.704,3 / 1.876,5 | 0,5% / 0,7% |
| Con il menu corretto | 39 in 393 s | 181,5 / 189,5 | 1.665,4 / 1.890,0 | 0,6% / 0,4% |

**Prima prova di ripresa in Codex.** Il titolare ha selezionato CONNECT F · Beta con `/resume` in D. Al prompt della conversazione ripresa il vecchio collegamento era ancora visibile. Soltanto alla successiva verifica con lo strumento si è aggiornata l’associazione. Le due note in direzioni opposte risultavano annullate, ciascuna con zero ritiri su un destinatario. Sette passi superati, un difetto. Alla chiusura, 12 processi figli e zero orfani.

**Correzione in prova.** Nella CLI Codex 0.178.0, Connect riconosce il titolo e le ultime righe del selettore visibile. Invio da solo su questa schermata segnala al registro di ritirare la vecchia sessione. Il registro controlla identità, terminale e versione. Nei test simulati, la chiusura del menu prima della scelta conserva il collegamento. Il rilevatore non usa la cronologia per identificare la nuova conversazione. I test coprono anche un menu passato rimasto sopra il prompt, una bozza e un terminale superato. I 140 test mirati in nove file sono passati. La prima verifica completa, avviata prima delle modifiche, ha restituito 10/11 con una sola asserzione fallita sul plurale di *messages*.

**Ripresa nella seconda beta, ore 15:13–15:23.** Eseguibile firmato `64e9ad3766bd7e87f131d08aa9734ac1ff465fd2c4762ef524f3d2801f198dfd`, componente ply-mcp `8e4effaa2f73ff9c7b67d62473717fe62b3c26d0b6007824f97f23c0205fed7b`. Nuovi terminali Claude su Main e Codex nella stessa cartella, con strumenti verificati. Collegamento BETA2 a due vie senza delega. La nota BETA2-STALE appariva in uscita e in entrata con la stessa età. Il destinatario non era in ascolto. Con il selettore di ripresa aperto in Focus la griglia ha mantenuto la nota e segnalato una decisione nel terminale. Dopo Invio su CONNECT F · Beta da parte del titolare era visibile la risposta originale F-OK con prompt libero. Prima di digitare altro il tester ha letto *Codex changed* e due terminali disponibili. Sulla mappa restava solo Claude, con zero collegamenti. Pannello *Messages 0*, nota annullata con zero ritiri su uno. Sei passi superati, otto processi figli, zero orfani e nessuna WebView residua. Cartella pulita allo stesso commit, nessun remoto.

**Limiti della ripresa.** La scheda può conservare il titolo del lancio originario anche se la CLI mostra il nome della conversazione ripresa. Il titolo non attesta l’identità. Invio nel selettore riconosciuto ritira il collegamento per prudenza anche se in seguito si annulla una scelta di cartella o si seleziona la stessa conversazione. Per ricollegarsi, chiudere il terminale quando si è pronti e usare **New → Resume…**, quindi ricreare i collegamenti. In questa prova è stata verificata la revoca. Restano da provare il nuovo collegamento dopo la riapertura e l’annullamento manuale con Esc. La seconda beta ha cambiato il riconoscimento del menu Codex e il plurale dei messaggi. Il giro dei due account Claude è stato eseguito sulla beta precedente, lo stop sulla prima build del pomeriggio.

**Verifica completa sulla seconda beta.** La prima esecuzione sui file stabilizzati ha superato i 392 file dell’interfaccia con 4.728 test passati e il fallimento intenzionale del banco. PPVP 10/11 per una sola asserzione Rust fuori da Connect. In `next_improvement_round_tests.rs` la prova `a_round_with_two_ais_keeps_what_the_second_opinion_keeps` ha letto l’evento *running* dopo aver già osservato lo stato *ready*. La prova isolata è passata. In `next_improvement_round.rs`, `finish` rimuove il lavoro dall’elenco, salva lo stato e rilascia il blocco prima della pulizia e dell’emissione finale. La funzione `settled` del test può quindi restituire il risultato prima dell’evento. Suggerisco di attendere anche quell’evento con un limite di tempo in una modifica separata. Il modulo e il test sono rimasti invariati.

**Esito delle 16:02.** Ripetizione integrale di PPVP con sei test Rust in parallelo invece di otto, senza variazioni al codice. Superati tutti gli undici controlli. Confermati i 392 file dell’interfaccia, 4.728 test superati e il solo fallimento intenzionale di `src/test/harness.test.tsx`. Build ordinaria senza ponte del tester e avvio in Chrome superati. Server di sviluppo assente. Rimane l’avviso preesistente del simulatore per `cli_seen_take`. Nessun nuovo campo persistito. La prova tecnica copre il laboratorio macOS e le versioni delle CLI indicate sopra. Nessun progetto reale, installazione o pubblicazione.

## 19 dicembre · Connect 6, ascolto a tempo su macOS

**Prima prova, ore 16:19–16:28.** Collaudo tecnico diretto da Codex con il tester firmato e la sola cartella sintetica, senza remoti. Due Codex CLI 0.178.0 aperti nella stessa cartella, primo turno di F prima di D, e Claude Code 2.1.353 su Main. Tre sessioni verificate, F ↔ D e A ↔ D senza deleghe. Preparando l’ascolto di D la schermata chiedeva ancora di avviarlo in Codex. Dopo una sola istruzione nel terminale è comparso *Listening now* con sei recapiti disponibili.

A ha inviato C6-ALBA-X3, F ha inviato C6-VENTO-Q7. Per entrambe una ricevuta su un destinatario. D ha ripreso l’ascolto da solo, prima con cinque e poi con quattro recapiti disponibili. Dopo *Stop timed listening* D ha mostrato i due codici e il prompt libero. Una terza nota da A, C6-NOTTE-Z4, è rimasta in coda con zero ritiri per oltre due minuti. Dopo annullamento esplicito, *Messages 0*, i tre terminali liberi e ancora solo i primi due codici in D. Uscita tramite ponte con 13 figli, nessun orfano o WebView residua. Cartella pulita allo stesso commit.

**Difetto riscontrato.** Per un istante all’apertura il tempo residuo indicava 38 minuti, poi 35. L’orologio dell’interfaccia era rimasto fermo mentre non c’erano scambi aperti. Il limite lato motore decorre sempre dalla preparazione. Riprodotto nel test del pannello con un campione di tre minuti prima. Ora la prima visualizzazione è limitata alla durata massima. Il rapporto della prima prova rimane di cinque passi superati e uno fallito.

**Copertura automatica.** Superati 33 test Rust Connect con il componente firmato, inclusa la prova di trasporto normalmente esclusa. Verificati destinatario e ticket, sei recapiti, revoca durante la verifica, sorgente aggiunta dopo la preparazione, modifica del collegamento, pausa, rimozione, scadenza, orologio retrocesso e nuovo input. Superati i due gruppi del componente MCP (11 e 9 test), 105 test mirati dell’interfaccia in sette file e, dopo la correzione, 29 test del pannello e del workspace. I gruppi dell’interfaccia si sovrappongono.

**Limite operativo.** Per ricevere in autonomia Codex deve tenere aperta una chiamata e ripeterla dopo ciascun ritiro entro il limite iniziale. La preparazione da sola non basta. Un turno terminato non riparte all’arrivo del messaggio. Resta valido il risultato della [prova della coda isolata](CONNECT_PHASE_0.md). Nessuna scrittura di Connect nei terminali e nessuna nuova configurazione globale delle CLI.

**Riprova, ore 16:32–16:39.** Eseguibile firmato `858e7681020def619eacb01751d2f40fc49404d4a06473fe65c57693d7d84d0c`, componente ply-mcp `6d901e8dda9825523bed76f893493581e1aba211678950364b0bf559765e81a4`. Due nuovi Codex verificati sulla stessa cartella, F2 ↔ D2 senza delega. Dopo oltre un minuto senza scambi, le prime due letture della preparazione indicavano entrambe sei recapiti e 35 minuti. Annullamento prima dell’avvio e seconda preparazione con lo stesso limite. D2 ha aperto una chiamata. F2 ha chiesto C6-COUNT per la revisione sintetica synthetic-c6. Prima *Picked up* con zero pareri e *Approve* disabilitato, poi COUNT-OK con un parere e *Your decision*. Solo dopo il clic nel pannello del tester la richiesta è passata a *Approved · awaiting receipt*, quindi *Approved* con zero messaggi pendenti. F2 ha riportato `approved`. D2 è tornato in ascolto con cinque disponibili e ha concluso dopo lo stop.

Nuovo avvio esplicito, sei disponibili. Una lettura della pagina ha superato i 15 secondi durante le suite automatiche in parallelo. Ho verificato il processo e ripetuto solo la lettura. *Listening now* prima di *Pause all*. Dopo *Resume links* restavano due sessioni e un collegamento. Il pannello chiedeva di preparare un nuovo ascolto. D2 ha concluso con C6-END e i due prompt erano liberi. Uscita tramite ponte con dieci figli, zero orfani e nessuna WebView residua. Cartella pulita, nessun remoto. Sei passi superati. L’esaurimento dei sei recapiti e la scadenza a 35 minuti sono verifiche del motore con orologio controllato. In questa riprova non sono trascorsi 35 minuti reali.

## 19 dicembre · Connect 7, prerequisiti e resoconti

**Perimetro.** Una richiesta di un agente può dipendere da un massimo di tre prerequisiti per collegamento e otto distinti per gruppo, tutti sullo stesso repository GitHub. La persona configura il collegamento. Il richiedente indica il commit del proprio lavoro. Ogni prerequisito indica separatamente il commit controllato. Una condizione su un ramo verifica la punta osservata al momento della lettura. Il controllo di una pull request verifica la revisione di testa della richiesta integrata. Un parere non sostituisce un controllo.

**Modello e integrazione.** Passati 38 test Rust di Connect, compresa la prova con tre processi del componente firmato. Tra i casi negativi figurano risposta parziale, CI senza controlli, esito positivo su un altro commit, ramo diverso, parere mancante, rimozione durante il controllo, revoca e cambio fra via libera e consegna. L’assenza di prove mantiene in attesa anche una richiesta delegata. Alla verifica finale fallita la consegna viene annullata. Un tentativo di resoconto da un altro agente o per uno stato già comunicato viene rifiutato. Passati i 20 test del componente MCP, 108 test mirati dell’interfaccia in sette file e TypeScript. Nessun campo salvato su disco.

**Interfaccia GitHub.** Verificati localmente otto documenti costruiti con le funzioni Rust di selezione e composizione estratte dai sorgenti, con da uno a otto prerequisiti sintetici. Il validatore GraphQL 16.15.0 ha riconosciuto una sola operazione di lettura per documento e zero errori rispetto allo [schema GitHub pubblicato da Octokit](https://raw.githubusercontent.com/octokit/graphql-schema/master/schema.graphql), impronta `50f341397d0141b476032a7d33f932a20f51cb65bdd3524e0f5b775a9d5b2bc7`. Il trasporto usa [gh api](https://cli.github.com/manual/gh_api) con documento GraphQL su stdin. Nessuna prova in rete su repository o account reali. Confermati i campi e la struttura delle query. Restano da verificare le autorizzazioni e le risposte del servizio con i controlli reali di un progetto.

**Prova tecnica in Plyloft Test, 17:11–17:19.** Eseguibile `f4893870ba860f7c4c2ba7be3fc5ebbe53251089d778d54ba699b5cf48a19ceb`, componente firmato `c23af8cb70b8f7c760a4344d8171179c991c8007757ef7c28075cb8d20c78503`. Due Codex reali in Connect Lab nella stessa cartella, con avvio della conversazione di F prima di D. Nella prima prova F ha chiesto C7-GATE per il commit locale a16236e7 con delega puntuale. Prerequisito separato sul repository sintetico, cartella senza remoto. Il parere favorevole di D conteneva una dichiarazione simulata di CI passata. La scheda è rimasta in attesa di GitHub con un parere su uno e il pulsante di approvazione disabilitato. Controlli alle 17:15:17 e 17:16:17. Il passaggio alla decisione personale ha mantenuto il blocco. Dopo annullamento F ha restituito `cancelled`.

**Secondo scambio.** Sostituzione esplicita del collegamento con C7-RESULT senza condizioni o delega. D in ascolto a tempo ha ricevuto la richiesta e dato il parere RESULT-OK. Dopo la decisione manuale del tester F ha annunciato la ripresa alle 17:18:34, poi il risultato di una somma alle 17:18:37. I due resoconti erano visibili sulla stessa richiesta. Due note con una ricevuta ciascuna, tre recapiti ancora disponibili. Dopo lo stop D ha riportato RUN-C7 e SUM-C7=42 nell’ordine previsto. La prima richiesta è rimasta annullata. Chiusura tramite il ponte con dieci figli, zero orfani e nessuna WebView residua. Cartella pulita allo stesso commit e senza remoti. Sei passi superati.

**Limiti.** Dopo la prova è stata chiarita la dicitura del requisito nell’interfaccia, per distinguere il risultato atteso dallo stato verificato. Due test mirati e controllo del linguaggio superati. Il tester nativo riportava la dicitura precedente. La lettura non prenota un ramo remoto e uno stato osservato può cambiare dopo la verifica. I resoconti dipendono dalla chiamata dell’agente. La consegna della decisione non certifica l’esecuzione del lavoro.

**Test separato di Next Improvement.** Nella prima esecuzione completa di PPVP della fase 7, Rust ha riportato 6.673 prove superate, 57 escluse e un errore in `a_pull_request_closed_without_merging_is_forgotten_and_a_taken_name_is_skipped`. È un caso diverso dalla prova sul secondo parere del pomeriggio. Confermato l’errore anche isolatamente. In tre esecuzioni con tracciamento dei comandi Git, due fallimenti hanno usato per il ramo i secondi 1797698115 e 1797698118, mentre i nomi occupati terminavano rispettivamente in 113/114 e 116/117. Quando il nome scelto coincideva con il secondo già occupato (1797698121), il suffisso `-2` è comparso correttamente.

Il titolare ha autorizzato la correzione del solo test. La copia di prova usa ora un hook locale `pre-push` temporaneo per far occupare al repository Git di prova il primo nome esatto proposto. Il test richiede sia il suffisso `-2` sia la conservazione del commit concorrente sul primo ramo. Tre esecuzioni isolate consecutive superate. Nessuna modifica al codice di prodotto di Next Improvement. La prima suite dell’interfaccia ha superato i 392 file con 4.734 test passati e il solo fallimento intenzionale del banco.

**Ripetizione integrale, ore 18:08.** La prima esecuzione si è chiusa con 10/11, unico errore quello di Next Improvement sopra descritto. Dopo la correzione del test, PPVP Tier 1 ha superato 11 controlli su 11. Suite Rust completa, controllo dei tipi, stesso esito sui 392 file dell’interfaccia, build ordinaria senza ponte del tester e avvio in Chrome. Resta l’avviso preesistente del simulatore per `cli_seen_take`. Nessun nuovo campo persistito.

## 19 dicembre · Connect 8, deleghe e avvisi

**Criterio.** La decisione rimane alla persona finché non sceglie la delega. La prima selezione autorizza una richiesta. La seconda consente fino a tre richieste fra gli stessi due interlocutori nel verso indicato, con argomento e commit identici. I 35 minuti decorrono dal salvataggio del collegamento. Il motore prenota una decisione alla creazione della richiesta e attende la conferma di trasporto prima di rendere disponibile la successiva. Un veto, una presa in carico manuale, una conferma persa o l’annullamento dello scambio delegato revocano le decisioni residue. Anche il ripristino dopo un cambio account richiede una nuova delega. I permessi della CLI restano separati.

**Collaudo nativo iniziato alle 18:21.** Due Codex nella stessa cartella sintetica, nessun remoto. Eseguibile firmato `6dfbfd4ac560d0053cae50ec6304a6ecf954c8d7da3c30a8826ee8a1606f0873`, componente `8fca0ed4eb93bb5d9ded3fc9949e7d8c75cbfe9172d1d3a3d4a654f5b0faf5f3`. Tutti i 41 test Rust di Connect superati con il componente firmato, inclusa la prova che la suite ordinaria esclude. Nel tester, modulo inizialmente manuale, poi una sola richiesta e infine tre con scelta distinta. F ha rivolto quattro richieste consecutive C8-REPEAT a D per lo stesso commit. In cronologia tre decisioni delegate con C8-YES-1, 2 e 3. Dopo C8-YES-4 una sola richiesta Connect attendeva la persona. Il turno terminato di D aveva una riga CLI indipendente. La scelta Open in Connect ha dato il focus all’articolo della quarta richiesta. Dopo la decisione manuale del tester, F ha mostrato quattro esiti positivi, Messages e il conteggio Inbox si sono azzerati.

**Barra laterale.** L’ispezione durante l’attesa ha individuato un percorso diverso per la riga di un altro workspace. Un test ha riprodotto il salto al terminale anziché allo scambio. Corretto il percorso in comune con Inbox e verificato anche il clic sulla barra renderizzata con due workspace simulati. Una sessione al lavoro mantiene la propria riga e una richiesta con più pareri ne ha una sola. Un clic dopo la rimozione della richiesta non cambia workspace. La build nativa delle 18:21 precede questa correzione, limitata al frontend.

**Avvisi.** Le decisioni manuali appaiono subito. Le attese di ritiro, parere, verifica o consegna appaiono in Inbox dopo dieci minuti dall’apertura. L’avviso di sistema contiene soltanto un conteggio e l’invito ad aprire Inbox. Una sola segnalazione per scambio al superamento della soglia, raggruppata per workspace nel medesimo controllo. Verifiche automatiche con preferenza attiva, preferenza spenta e persona presente, compreso il mancato reinvio al cambio di preferenza o di visibilità.

**Attesa reale.** F ha accodato C8-WAIT-10M. Dopo otto secondi il canvas mostrava un solo scambio con indicazioni di entrata e uscita e zero richieste per la persona. A 10m 29s, un avviso nella barra laterale e una sola riga Message queued in Inbox. A 10m 52s il clic ha aperto il messaggio. Dopo un singolo ritiro, D ha riferito l’etichetta corretta, lo scambio risultava ricevuto da uno su uno e il conteggio si è azzerato. Preferenza degli avvisi di sessione attiva nel profilo di test. Non è stato possibile certificare tramite il tester la visualizzazione del banner macOS.

**Due account Claude sulla stessa cartella.** Sulla stessa build aggiunte A su Main e B su Connect Test senza modificare gli account. Tre collegamenti fra quattro terminali. D ha scritto ad A, F a B, entrambi tramite il destinatario verificato. Il ritiro di B ha restituito soltanto LAB-INDIGO-317, lasciando LAB-LIME-842 in coda per A. Il ritiro successivo di A ha consegnato il secondo codice e azzerato la coda. La prova verifica i due account in parallelo. Il passaggio di una stessa sessione tra account è stato provato nelle build precedenti e nei test automatici.

**Uscita.** Prova tecnica diretta con Codex, 8 passi superati, nessuno fallito, un passo non verificabile per il banner di sistema. Alla chiusura tramite ponte il tester rilevava 16 processi figli, zero orfani e zero WebView residue. Cartella sintetica invariata e senza remoti. Con due CLI per circa 14m 35s, 88 campioni della memoria residente del solo processo host fra 173 e 186 MiB. Con quattro CLI per circa 2m 51s, 18 campioni fra 174 e 175 MiB. Questi valori escludono figli, GPU e processi WebKit.

**PPVP delle 18:46.** Undici controlli su undici. Verifiche Rust concluse senza errori. La correzione della barra laterale e i test aggiuntivi sono entrati prima dei controlli TypeScript e dell’interfaccia. 393 file, 4.743 prove superate, un fallimento atteso dalla suite. Build standard senza ponte, avvio Chrome e sincronizzazione delle versioni superati. Nessun server di sviluppo attivo. Rimane il precedente messaggio del simulatore per la sottoscrizione a `cli_seen`. Nessun nuovo campo persistito.

## 19 dicembre · Regressioni e misure per la fase 9

**Compare.** Prova d’integrazione sul componente reale con terminali simulati. Due coppie, progetto e copia. Con la bozza della copia aperta e una parte del testo selezionata, apertura della richiesta Connect relativa al progetto e ritorno alla griglia. La barra di modifica, il campo, la selezione, il testo e la coppia sono rimasti invariati. Zero chiamate di scrittura nella PTY. La prima versione del test confrontava erroneamente la barra chiusa con il modulo di modifica. Corretta la precondizione, nessuna modifica a Compare.

**Prestazioni.** Chrome isolato con canvas reale, terminali xterm con WebGL e dati locali simulati. Per dimensione, 20 cicli di riscaldamento e altri 100 di zoom, adattamento, modalità compatta, Focus e ritorno. Larghezza alternata fra 1080 e 1420 pixel. Prima e dopo gli ultimi 100 cicli, liberazione della memoria JavaScript inutilizzata e conteggio dei nodi e gestori. Per ciascuna delle tre viste, 60 scritture sintetiche collettive fino al completamento delle callback xterm. Tempi in millisecondi, percentile 95.

| Terminali | Collegamenti accessibili | Griglia / canvas / ritorno | Heap JS in KiB | Nodi DOM | Gestori |
|---|---|---|---|---|---|
| 5 | 4 | 0,8 / 0,6 / 0,4 | 6499 → 6883 | 864 | 388 |
| 10 | 9 | 1,0 / 0,7 / 0,5 | 7616 → 8015 | 1239 | 593 |
| 15 | 14 | 1,3 / 0,8 / 0,5 | 8407 → 8750 | 1614 | 798 |

Nodi e gestori stabili per tutte e tre le configurazioni, nessuna perdita di contesti WebGL. L’heap è cresciuto di 343–399 KiB. La prova breve non dimostra stabilità a regime. Questi tempi misurano il trattamento dei dati in xterm ed escludono PTY, latenza del modello e visualizzazione del fotogramma. Il primo tentativo si è fermato sul metodo di focus del tester per SVG. Usando Tab e Invio si è selezionato il collegamento in ogni dimensione. Il primo cambio di dimensione ha lasciato caricata la configurazione precedente perché variava soltanto il frammento dell’URL. Per 10 e 15 terminali la pagina è stata ricaricata, verificando il numero effettivo di nodi e terminali.

**WebKit.** WKWebView isolata senza memoria permanente, stesse tre dimensioni, due ordini di sovrapposizione per dimensione. Sei prove superate su sei, nessun contesto WebGL perso, identità di tutti i terminali invariata al ritorno da Focus, selezionata la scheda visibile con gli eventi di trascinamento simulati. L’albero di accessibilità di Chrome esponeva tutti i collegamenti e nessun pulsante senza nome. Resta aperto l’ascolto con VoiceOver.

**Build delle 18:48 e riavvio a freddo.** Eseguibile locale firmato `cb5a501c0a9461596a68318506100aafb8b87c008552fbf87aade6835d71db90`, con la correzione della barra laterale. Il componente MCP conserva il CDHash `afa8c00e006acf5e3145cf005a41186e4c0b7896` della prova con quattro terminali. Tre passi superati. Inbox vuota, quattro sessioni offerte per la riapertura manuale, nessuna CLI in esecuzione. Connect spento. Dopo la riattivazione, zero sessioni, collegamenti, messaggi, cronologia o richieste. Uscita tramite ponte senza orfani. Il salto tra workspace resta verificato in simulazione, dato che il profilo di prova contiene solo Connect Lab.

**Prima di una pubblicazione.** La matrice T01–T15 distingue le prove automatiche e native da quelle ancora aperte. Le prove del banner e del recupero sono documentate nelle sezioni seguenti. Restano esterne al laboratorio la CI su un vero repository con Ship attivo e la prova Windows. La disponibilità degli strumenti automatici resta vincolata alle versioni delle CLI verificate su Mac. Prove tecniche guidate da Codex come richiesto, senza convalida formale da un agente Claude.

### Cambio account interrotto e avvisi del 19 dicembre

**Prima della correzione, 18:52–19:10.** Il passaggio da Main a Connect Test ha annullato la richiesta delegata di D verso A. D ha ricevuto `cancelled`. Dopo diversi minuti nel menu di copia, il titolare ha scelto Exit Claude Code. La CLI ha restituito codice 0. Mancavano entrambi i pulsanti di recupero. Il test di regressione ha riprodotto il difetto. Il messaggio indipendente da F verso D è rimasto al suo posto.

**Avviso a dieci minuti.** A 9m52s Inbox vuota. A 10m12s una voce, direzione F → D, contatori in entrata e uscita, pulsante Open in Connect sul messaggio corretto. Ricezione della nota da parte di D in un turno richiesto espressamente, rimozione dei contatori e nessun reinvio. Consenso per le notifiche verificato nel tester. Il titolare non ha visto il banner né la voce nel Centro Notifiche. macOS ha registrato un rifiuto del client precedente alle 19:07:27. Alle 19:13:27 ha esplicitato il conflitto fra i due sistemi anche per una fine turno. Il plugin di invio usava NSUserNotificationCenter dopo che il controllo del permesso aveva attivato UNUserNotificationCenter. Il primo collaudo ha registrato otto passi superati, un errore di recupero e zero orfani su dieci processi figli. La segnalazione visiva del banner assente è arrivata dopo la chiusura del rapporto.

**Recupero, 19:10–19:18.** Tester firmato `24e5540dad645c4773c685dc03977d66b876d908f428937660227bf51a99bdee`. Al secondo tentativo, nuova delega temporanea e richiesta in corso. Interruzione volontaria dello stesso menu oltre due minuti dopo l’avvio. Il titolare e il tester hanno visto Try Connect Test again e Continue on Main. Ritorno su Main, risposta con il marcatore sintetico e la parola precedenti. Due sessioni, zero collegamenti, zero messaggi aperti. Quattro passi superati, zero orfani su otto processi figli. Entrambi i collaudi sono stati guidati da Codex tramite il ponte del tester. La scorciatoia Cmd-Q fisica resta distinta dall’uscita via ponte.

**Controlli automatici.** 280 test mirati superati fra Connect, Compare e cambio account. Il nuovo test copre l’uscita tardiva dopo la domanda, il prompt aperto, lo stato sconosciuto e la sostituzione del terminale. Per il canale comune, due test hanno evidenziato la vecchia consegna e la falsa conferma in caso di rifiuto. Dopo la correzione, 60 test mirati superati su notifiche, destinazioni e aggiornamenti, con simulazione del percorso Windows.

### Avvisi nativi e cinque terminali, dalle 19:26

Build locale firmata `f1ba19bb56c17096458884629cb1ef133d5fb243b924d6948477b7d98bb33120`. Due Codex reali e tre shell nella stessa cartella sintetica. Nessun aggiornamento della CLI o intervento sugli account. Il precedente avviso di Codex 0.178.0 indicava che il suo updater non era riuscito a riconoscere il metodo di installazione.

**Consegna.** Il canale comune usa UNUserNotificationCenter su Mac, con il consenso esistente e senza nuovi tentativi in caso di esito incerto. Il titolare ha visto gli avvisi ordinari di fine turno dei due Codex. Nota in coda dalle 19:28:56 circa. Un solo banner di Plyloft Test registrato da macOS tra le 19:38:40 e le 20:01:00, alle 19:39:18, circa 22 secondi dopo la soglia. Il titolare ha confermato il banner di Connect e l’apertura dell’Inbox al clic. Il tester non ha registrato il gesto fisico. In secondo piano il contatore laterale può rimanere indietro perché il suo orologio si ferma a finestra nascosta. In primo piano, Inbox 1. Verificato separatamente Open in Connect fino al messaggio F → D. La soglia dei dieci minuti non garantisce puntualità al secondo. L’applicazione continua a dedurre il clic dal ritorno in primo piano entro venti secondi.

**Terminali.** Il canvas ha incluso solo i due agenti. Prima e dopo griglia, ingrandimento, canvas e Focus, le tre shell avevano gli stessi PID e misuravano rispettivamente 21×38, 21×38 e 21×82 righe per colonne con `stty size`. La prima, ingrandita, è passata a 45×125. Durante il rientro di D dopo Focus, una lettura transitoria del buffer ha dato zero righe. Alla lettura successiva c’erano il prompt e 21 righe. Ripetendo il ciclo con una bozza non inviata, lo stesso testo era presente a 21 righe, a 42 in Focus e a 21 al ritorno. Il tester ha eseguito i comandi di misura nelle sole shell. Nessun invio della bozza.

**Memoria residente, KiB.** Tre letture di `ps` sugli stessi processi tra le 19:31 e le 20:01.

| Processo | Prima | Intermedia | Ultima |
|---|---:|---:|---:|
| Plyloft Test | 177952 | 177840 | 178016 |
| Codex D | 361296 | 362080 | 363248 |
| Codex F | 371760 | 372096 | 371936 |
| Tre shell insieme | 12944 | 12944 | 12944 |

Misura di circa 30 minuti con cinque terminali, prevalentemente inattivi. Esclusi i processi WebKit, gli strumenti e i figli delle CLI. Non misura la memoria complessiva né prova l’assenza di perdite a lungo termine.

**Scadenza reale.** A 34m49s, un messaggio in attesa. Alle 20:04:09, dopo 35 minuti, Inbox e contatori azzerati, bozza integra, due sessioni e un collegamento. In Messages, zero scambi aperti e stato Expired per la nota. Uscita via ponte con 13 processi figli, zero orfani. Laboratorio pulito, stesso commit, zero remoti. Undici passi tecnici superati su undici. Non equivale a una sospensione fisica del Mac per tutta la durata.

**Verifica finale.** Prima esecuzione di PPVP iniziata durante la verifica di Continue on e conclusa con 11/11. La parte Rust era partita prima dell’estensione sugli avvisi. Ripetizione completa sul codice aggiornato, 11/11 e codice di uscita 0. Vitest su 393 file, 4.753 test superati e un fallimento atteso. Rimane il precedente messaggio del simulatore `cli seen: subscription failed`. Nessun campo persistito aggiunto. Per le notifiche, il riscontro visivo riguarda la fine turno di Codex e la nota Connect. La consegna da PR, aggiornamenti, swarm e pulsante di prova non è stata verificata dal vivo per ogni origine. Il cambio account reale è stato provato sulla build firmata precedente alla correzione delle notifiche. I suoi test di regressione sono inclusi nella verifica finale.

**Piano alle 20:05.** Mantenere il perimetro del laboratorio. Provare due coppie Compare con dettatura e modifica vere, il rifiuto di un comando da parte del titolare, due finestre, le interruzioni e i formati CLI ancora aperti nella matrice. Organizzare separatamente VoiceOver, stop oltre la scadenza, Windows 11 e prove esterne su CI e Ship. Queste ultime richiedono un ambiente espressamente autorizzato. Non è stato eseguito alcun push.

## 19 dicembre · verifiche aggiuntive nel laboratorio

**Perimetro.** Stessa build firmata della prova precedente. Collaudo tecnico macOS da Codex tramite il ponte del tester con due progetti sintetici. Nessuna installazione e nessuna convalida formale tramite agente Claude. La prima apertura ha mostrato che il profilo predisposto dal comando di inizializzazione conteneva i workspace ma mancava la configurazione dei progetti. Uscita pulita, predisposizione dei due progetti a tester chiuso e secondo avvio. Il Mac non dispone di una VM Windows.

**GitHub.** Il titolare ha autorizzato unicamente un repository privato di laboratorio, due rami sintetici, una PR di prova e un workflow minimo senza segreti. Nessun codice di Plyloft nel repository. Workflow senza checkout e senza permessi, sola verifica del nome del repository. La lettura GraphQL preliminare ha restituito due controlli superati sulla revisione di prova, con `main` ancora su una revisione distinta, PR aperta senza commenti e senza auto-merge. Non autorizzati merge, modifiche ad altri repository o pubblicazione di Plyloft.

**Ponte.** Sei test Rust su sei nel gruppo `connect::transport::roundtrip`, incluso il caso normalmente ignorato che usa l'eseguibile ply-mcp firmato della build. Con tre client sintetici in processi distinti, il secondo pickup, la stessa risposta ripetuta, il rapporto duplicato e la risposta successiva alla disconnessione vengono rifiutati. La mancata ricevuta lascia uno stato incerto. Il test copre il protocollo con processi veri, senza indurre un guasto nelle conversazioni interattive. Il prodotto espone una sola finestra principale e instrada una seconda apertura alla prima.

**Compare e dettatura.** In Connect Lab, due coppie di terminali reali, una nel progetto e una nella copia di lavoro C9 Compare. Account distinti per Claude, due Codex. L'editor del primo scambio mostra la risposta corretta. Modifica e nota sopravvivono al canvas e al ritorno in griglia dopo un altro turno della sorgente. La seconda coppia indica quale passaggio completare o annullare prima di procedere. Solo il file del modello locale Whisper small è stato copiato nel tester. Il titolare ha autorizzato il microfono, dettato nel Codex della copia e confermato la comparsa del testo dopo un ritardo. Trascrizione imperfetta («prova a nuova verde»), non inviata, nessuna contaminazione della prima coppia. Nessun clic del tester per inoltrare o inserire una risposta di Compare. La lettura dell'inizio del turno di Codex non era certa, quindi l'inclusione della domanda è rimasta disabilitata. VoiceOver attivato e spento dal titolare, apertura del benvenuto. Il nome accessibile DOM contiene entrambe le chat e la freccia. Lettura vocale e direzione percepita non convalidate.

**Passaggio a Connect CI.** I quattro PID di Connect Lab sono rimasti attivi. Entrambi i Codex del nuovo progetto hanno chiesto fiducia. Due richieste distinte segnalate al titolare, che le ha risolte personalmente. Timeout di 30 secondi su app.state e poi ui.locate. Anche il campionamento separato tramite ps si era fermato prima del cambio di progetto. Il ponte del tester serve un solo client alla volta e attende la fine di ps in process_tree. Ripresa spontanea senza riavvio. La causa del rallentamento di ps non è determinata.

**CI con due Codex.** Alle 21:02:46 e alle 21:03:47, per C9-CI-HOLD la CI è Verified e main è Different commit. Ricevuto il parere favorevole, il richiedente continua ad attendere, il pulsante Approve è disabilitato. Dopo l'annullamento confermato dal tester Codex riporta cancelled. Sostituito il collegamento per C9-CI-GO con ramo lab-review e delega singola per lo stesso commit. Alle 21:05:34 CI e ramo risultano entrambi Verified, un parere favorevole su uno, decisione delegata, approved alla sorgente e zero richieste aperte. Le successive letture di GitHub confermano le stesse due teste, gli stessi due controlli, la PR aperta senza commenti e auto-merge disattivato.

**Ship.** Una copia di laboratorio del codice ha eseguito un test Rust aggiuntivo, senza credenziali necessarie né chiamate GitHub. Nello stesso processo, una scheda con merge automatico previsto e una richiesta con CI riferita a un altro commit. La richiesta resta in attesa. Il merge previsto resta invariato. Si simula poi il fallimento dei controlli sulla scheda e si avvia il primo tentativo locale di riparazione. L'arrivo del controllo di Connect, la rimozione della sessione e una lettura tardiva annullano lo scambio, senza alterare la scheda né aprire un secondo tentativo. Ricompilati i test dal codice di prodotto, 10/10 controlli mirati superati. Non sono stati attivati merge o riparazione sulla PR reale.

**Rifiuto.** Nel secondo Codex di Connect CI la richiesta esplicita sul comando innocuo printf ha prodotto Asks you something, anche nel conteggio di Connect. Il titolare ha premuto Esc. Codex indica annullamento della richiesta e interruzione della conversazione. Nessuna risposta automatica osservata. Il successivo messaggio sintetico C9-SLEEP è rimasto in coda alle 21:07 con contatori In e Out distinti.

**Durata e riapertura.** Lo stop manuale registrato da macOS è durato 25 secondi, dalle 21:09:28 alle 21:09:53. Alle 21:43:30 il messaggio ha superato la sua finestra di 35 minuti. Il tester mostra Expired Agent · Message, Messages 0 e il collegamento ancora presente. Nessun testo ricevuto nel prompt. Rimane da provare un intervallo di sospensione fisica che attraversi la scadenza. Rientro in Connect Lab con i quattro PID iniziali, modifica, nota e dettatura ancora presenti. Una seconda apertura ordinaria del bundle mantiene il PID dell'app. All'uscita 26 figli e zero orfani. Avvio successivo senza ripresa automatica, Inbox propone di riaprire le quattro sessioni del Lab. Zero collegamenti e Connect spento.

**Memoria.** Dal campione delle 21:10:14 alle 21:43:48, 68 letture a intervalli di circa 30 secondi con sei CLI aperte, sostanzialmente inattive. RSS in KiB. WebContent e Networking sono attribuiti per coincidenza del secondo di avvio e scomparsa alla chiusura del tester. Il processo GPU iniziale è scomparso dopo lo stop e non è incluso. Le letture precedenti al timeout di ps non vengono usate per questo intervallo.

| Processo | Primo | Ultimo | Minimo | Massimo |
|---|---:|---:|---:|---:|
| Plyloft Test | 200640 | 200832 | 200640 | 201184 |
| WebContent | 459312 | 467632 | 459312 | 468944 |
| Networking | 7456 | 7248 | 7248 | 7504 |

WebContent è cresciuto di circa 8,1 MiB. Il campione non misura la memoria complessiva e non esclude una perdita sul lungo periodo.

**Terminali.** Quattro serie di 13 marcatori letti dalla stessa shell con risposta univoca, poi ripetizione del confronto a 15 terminali. Ogni mediana esclude il primo campione. Il ponte legge il testo di xterm, senza misurare la presentazione del fotogramma. Il primo ciclo con Invio separato aggiungeva i 600 ms di SUBMIT_PAUSE_MS del tester. Per il secondo ciclo, nella sola shell con lettore già avviato, il marcatore e il ritorno a capo viaggiano insieme. Nessun cambiamento nell'app.

| Terminali | Connect | Mediana, ms | Massimo, ms |
|---:|---|---:|---:|
| 5 | Spento | 116 | 261 |
| 5 | Attivo | 254 | 280 |
| 10 | Attivo | 242 | 343 |
| 15 | Attivo | 131 | 174 |
| 15 | Attivo, seconda serie | 117 | 170 |
| 15 | Spento | 246 | 273 |
| 15 | Spento, seconda serie | 251 | 269 |
| 15 | Riattivato | 264 | 272 |

104 risposte su 104, inclusi i primi campioni. Quindici zsh presenti alla fine e la prima shell espansa a 45 × 125. Il tempo include i passaggi nel tester, nel terminale e nella shell. La variabilità nelle ripetizioni impedisce di attribuire una differenza a Connect. Le shell non hanno nodi sul canvas. Le prove precedenti con nodi e WebGL completano soltanto una parte della copertura.

**Revisione automatica.** Nella prima shell del laboratorio è stato avviato Codex 0.178.0 con `--no-daemon --approve-for-me`. Confermati nel processo sintetico l'argomento, la richiesta esplicita di autorizzazione, il marcatore C9-AUTO nel risultato e il ritorno al prompt senza una scelta della persona. È un confronto sul comportamento della CLI. Questa shell non disponeva del collegamento MCP di una tile Codex. Nessuna modifica delle impostazioni globali di approvazione.

**Rapporti tecnici del tester.** Sessioni locali del 19 dicembre identificate dall'ora d'inizio. Alle 20:41:49 dieci passi superati, due non verificabili e nessun fallimento registrato. Seguono la calibrazione delle 21:45:27 (3/3), la prova con Invio separato delle 21:47:53 (3/3) e la ripetizione delle 21:50:49 (4/4). Ultime tre chiusure con 3, 15 e 18 figli, zero orfani. Nessun cambiamento eseguibile nel checkout di consegna in questa estensione di collaudo. Resta valido il PPVP 11/11 della build provata.

## 20 dicembre · recupero e nuova convalida

Il 19 dicembre, tra le 22:51 e l’interruzione, le correzioni erano nella sola cartella temporanea. Al rientro la cartella non era più disponibile. La copia pubblica locale conteneva ancora gli 81 file con l’impronta delle 22:51. Il 20 dicembre sono stati verificati e duplicati in un ambiente persistente. Le modifiche sono state ricostruite e sottoposte nuovamente ai test. Lo sviluppo è in modalità Direct, senza revisione di un secondo agente. Nessuna pubblicazione autorizzata.

### Riscontri della sessione interrotta

Dati ricavati dagli esiti osservati nella conversazione. I log della cartella temporanea non sono disponibili. Le misure riguardano il codice di quella sessione e non certificano la build successiva.

- Chrome locale, quindici sessioni simulate, 40 minuti, 241 cicli e 1.205 rientri da Focus. Tutte le schede presenti, zero eccezioni osservate. Nei 41 campioni dopo raccolta dei rifiuti, 1.399 nodi e 264 gestori di eventi. Heap JavaScript da 4.150 KiB a 4.950 KiB, da 4.902 a 4.950 KiB negli ultimi venti minuti. CPU osservata nei processi del browser pari a 83,4 secondi in 2.400,49 secondi. Questo carico non include la PTY o WebKit e non esclude crescite più lente.
- Griglia sintetica con xterm, WebGL e canvas, poi Focus e ritorno. A 5, 10 e 15 sessioni tutti i 288 caratteri sono arrivati una volta nel terminale atteso, nessun contesto WebGL perso. Fra il tasto simulato e il primo fotogramma dopo il rendering del carattere, mediane da 29,3 a 32,4 ms e 95º percentile fino a 33,5 ms. Il test esclude shell, percorso di input nativo e presentazione fisica sullo schermo.
- Il PPVP notturno ha rilevato l’uso diretto di Git nel nuovo test del worktree. Corretto il test usando la funzione comune del progetto. Entrambi i controlli superati alla ripetizione mirata. Non risulta un PPVP completo valido per quella copia. La firma della build aveva superato il limite di 60 secondi. Il tester precedente è rimasto al suo posto.

### Difetti riprodotti il 20 dicembre

| Difetto prima della modifica | Controllo dopo la correzione |
|---|---|
| Invertendo i destinatari si duplicava una richiesta aperta | A parità di mittente, testo e revisione una sola richiesta o nota aperta per gruppo. Si conserva l’ordine di presentazione. Un gruppo differente resta disponibile e dopo la chiusura si può ripetere la richiesta |
| Un parere registrato a mano mentre il ponte verificava il ritiro annullava tutto il gruppo | Il ritiro superato dal parere termina senza fornire il testo. Rimangono il parere e l’attesa dell’altro revisore. Restano attive le verifiche di identità e revisione |
| Dopo il secondo parere, sulla linea del primo revisore spariva il mittente della risposta | Ogni linea mostra il parere del proprio revisore. La descrizione accessibile esplicita il verso anche a parole. Resta da ascoltare con VoiceOver |
| L’indicatore della griglia apriva l’elenco, lasciando alla persona la ricerca dello scambio | Il clic porta al messaggio relativo a quella chat e dà precedenza alle decisioni della persona, poi all’attesa più vecchia. Nessuna scrittura nella PTY |
| Una decisione compariva in Inbox senza il numero sulla barra laterale della finestra in secondo piano | Il conteggio di Connect usa anche l’ora di pubblicazione delle righe, senza riattivare il timer globale. Verificate comparsa, assenza di doppioni, scadenza e revoca con orologio della barra fermo |

**Concorrenza e isolamento.** Il test Rust `five_sessions_keep_the_other_pair_alive_in_every_order` prova le 720 permutazioni di sei eventi per ciascuna di quattro interruzioni. Tre identità Claude e due Codex, due profili Claude, stessa cartella. D richiede A e F, B attende C. I sei eventi sono due pareri, un doppione di A, la decisione, l’interruzione e la risposta di C. Le interruzioni sono il cambio account di A, la chiusura di F, la pausa con riattivazione di A e un nuovo invio di D. In 2.880 sequenze, 17.280 eventi programmati, nessuna ripresa dopo revoca e sempre una decisione indipendente disponibile per B. Ogni sequenza controlla anche il ciclo e il duplicato a destinatari invertiti. L’ordine è deterministico. Un test distinto avvia due thread reali sulla stessa versione con decisioni opposte. Un solo successo e un solo incremento della versione.

**Rimozione della copia.** In un repository Git temporaneo senza remoto, una richiesta con commit completo ha due controlli consecutivi alla consegna. Il primo identifica il commit atteso. Dopo la rimozione fisica del worktree usa e getta il secondo fallisce. Sul socket locale il richiedente riceve un errore, senza esito favorevole. La richiesta è annullata e non consente resoconti. L’esecuzione contemporanea di Ship con effetti su GitHub rimane distinta.

**Verifica mirata del 20 dicembre.** Due test del backend e due dell’interfaccia falliti prima delle correzioni. Sulla copia corretta superati 343 test in 19 file dell’interfaccia e 48 controlli Rust, inclusi i 46 di Connect con client sintetici, il componente già firmato e i due controlli sull’avvio dei processi. La CLI installata è passata alla 0.179.0. Il risultato del test con client sintetici non dimostra la compatibilità della nuova CLI.

### 20 dicembre · gruppo reale e contatori

Collaudo tecnico macOS da Codex con il tester del progetto su dati sintetici. Nessun agente esterno di convalida. Due prove distinte, con rapporti locali identificati dall’ora di avvio. macOS 27.3, Claude Code 2.1.353 e Codex 0.179.0 incorporato. Versioni diverse da quelle elencate nei confini del comportamento restano manuali.

**Prima build, 10:26:47.** Eseguibile firmato `d02a6db96bf39df8f7acb5a4a5e2f380705350ee1480ab6e6c61d8acb6b506c8`. Nove passi superati, uno fallito.

| Passo | Azione | Riscontro |
|---|---|---|
| 1 | Aprire il profilo isolato | Zero sessioni, zero collegamenti |
| 2 | Due Claude su profili diversi e due Codex nella stessa cartella | F, D e A con strumenti verificati, zero vicini prima dei collegamenti |
| 3 | Chiedere due pareri da D, rispondere da Claude | Il clic sul contatore seleziona la richiesta. Un parere su due, approvazione disabilitata |
| 4 | Rispondere anche da F, aprire la riga Inbox | Due pareri distinti e una sola decisione, articolo corretto |
| 5 | Verificare il contatore laterale | **Fallito.** La riga era presente ma mancava il numero in secondo piano |
| 6 | Superare dieci minuti | Una sola richiesta in ritardo |
| 7 | Lasciare la domanda aperta e approvare il parere sintetico oltre mezz’ora | A 30 min 1 s ancora sospesa, a 30 min 13 s in attesa di ricevuta. Turno di D concluso in 30 min 25 s con una risposta. F è rimasto al prompt con il proprio esito |
| 8 | Da D inviare una sola nota a F | Un indicatore in uscita e uno in entrata. Una prima istruzione di ritiro con limite di dieci secondi, opzione assente da `receive`, ha dato STOP. Nota ancora in coda |
| 9 | In F usare `receive` senza argomenti | Marcatore corretto, zero attese e nessun reinvio |
| 10 | Chiudere il tester | Sedici figli, zero orfani e zero webview residue |

**Misure durante il passo 7.** Dalle 10:42:16 alle 11:00:17, 19 campioni al minuto. Processo principale fra 174.864 e 175.392 KiB di memoria residente, 47,18 secondi CPU nell’intervallo. Somma dei 16 figli osservati fra 1.502.320 e 1.503.632 KiB, 32,79 secondi CPU. La somma può contare più volte pagine condivise. Restano fuori i processi WebKit di sistema e l’attività di altre applicazioni, fra cui una compilazione parallela. Queste misure descrivono l’attesa, senza isolare il costo di Connect.

**Seconda build, 11:03:47.** Eseguibile firmato `cd9babbe323c50f01c98bba17669f7d817f5148bbbb0d3934cef920c49ca509d`. Sei passi superati. Il tester ha operato sul DOM della finestra reale. I pareri sono stati registrati manualmente nell’interfaccia.

| Passo | Azione | Riscontro |
|---|---|---|
| 1 | Aprire Claude e due Codex nel laboratorio | Griglia inizialmente vuota, poi tre terminali e due linee |
| 2 | Ripetere la richiesta con i due destinatari invertiti dopo un parere | Doppione respinto, una richiesta con un parere, approvazione disabilitata |
| 3 | Registrare il secondo parere, aprire e rifiutare | Una riga, apertura sulla richiesta corretta, conteggio azzerato |
| 4 | Nascondere il tester prima della nuova domanda e dei pareri | Con finestra invisibile e senza focus, nessuna decisione a 1/2, Inbox 1 e una decisione a 2/2 |
| 5 | Dalla riga aprire la seconda richiesta e rifiutare | Articolo corretto e azzeramento ancora a finestra nascosta |
| 6 | Uscire con la finestra nascosta | Undici figli, zero orfani e zero webview residue |

### 20 dicembre · sincronizzazione delle cartelle Claude

Il primo PPVP ha superato dieci controlli su undici. Fra i test Rust è fallito soltanto `off_the_window_s_thread_a_session_waits_a_moment_for_a_change_to_finish`. La cartella collegata mancava dopo la conclusione del cambio. I file relativi agli account erano identici alla versione 1.181.0. Dieci ripetizioni singole e tutti i 120 test dei profili e della condivisione sono passati, ma ripetendo il caso in 200 processi separati, quattro alla volta, è fallito sei volte con la stessa asserzione.

Il registro può sparire quando la routine che termina il cambio detiene ancora il blocco. La sessione usciva dall’attesa prima che l’aggiornamento potesse acquisire quel blocco. Un nuovo test prolunga volutamente l’intervallo di sei cicli di controllo e ha riprodotto il difetto. Ora la sessione che ha già visto un cambio pendente, fuori dal thread della finestra, ricontrolla il registro dopo il rilascio del blocco. Invariati il limite di 1,5 secondi, il percorso immediato per la finestra e il controllo sotto blocco prima dell’aggiornamento. Passati 121 test dedicati e 200 su 200 ripetizioni del caso originale. Solo cartelle temporanee. La prova non garantisce il completamento se il cambio dura oltre il limite o se inizia un altro cambio.

### 20 dicembre · terza build e isolamento tra coppie

**Avvio alle 11:13:40.** Eseguibile firmato `57c0c0600864c393b1bd48e82df292ecd5d96e32e69bb87d9886d5916ff67d11`, componente firmato `e53d140e8acf01b91783481043825fcf55e96820aa9ab3be2de95c7244111301`. Superato anche il test normalmente escluso `real_sidecars_roundtrip_and_disconnect` con il componente di questa build. Collaudo tecnico macOS da Codex, dieci passi superati. Cartella sintetica invariata alla fine. Nessuna comunicazione con progetti reali.

| Passo | Azione | Riscontro |
|---|---|---|
| 1 | Aprire il profilo isolato | Griglia, canvas e Inbox senza attività residua |
| 2 | Tre Claude e due Codex nella stessa cartella, interrogare F prima di D | A su Main, B e C su Connect Test. Cinque conversazioni con strumenti disponibili, nessun interlocutore iniziale |
| 3 | Collegare D ad A e F a B, inviare due note diverse dai Codex | Due messaggi, due indicatori in entrata e due in uscita |
| 4 | Ritirare la nota in A e verificare C | A riceve il marcatore di D. C, sullo stesso account di B, vede zero interlocutori. Rimane in coda solo F verso B |
| 5 | Ricevere in B e aprire il menu del profilo | B riceve il marcatore di F, zero attese. Disponibile Continue on Main mentre A è attiva. Menu richiuso senza trasferimento |
| 6 | Inviare due richieste identiche per testo e revisione sulle due coppie, sospendere e riattivare D con A | Solo D riceve la cancellazione. La richiesta non ricompare. F aspetta ancora B |
| 7 | Ritiro e parere contrario da B | Solo F riceve il rifiuto, nessuna richiesta pendente |
| 8 | Lasciare una bozza in D, canvas, Focus, griglia e Compare | Bozza intatta a 42 e 19 righe |
| 9 | Spegnere Connect | Cinque processi delle CLI invariati, zero collegamenti, bozza ancora nel prompt a 21 righe |
| 10 | Uscire dal tester | Diciannove figli, zero orfani e zero webview residue |

**Copertura al mattino.** La verifica di Codex 0.179.0 copriva avvio, identità alla chiamata, invio, ricezione, attesa, risposta, annullamento e rifiuto. Il riconoscimento del prompt iniziale era coperto anche da un test con righe ricostruite. La prova assistita serale aggiunge il trasferimento fra account e le selezioni reali nei menu.

### Verifica conclusiva del 20 dicembre

Seconda esecuzione integrale di `./scripts/ppvp.sh` terminata alle 11:39 sul Mac. **Undici controlli superati su undici**, compresi i test Rust dell’intero workspace, i contratti del progetto con la suite Vitest, la build ordinaria senza ponte del tester e l’avvio in Chrome. Nessun server di sviluppo attivo. I controlli sui processi omonimi sono informativi. Per le tre istanze di laboratorio il tester ha controllato i rispettivi processi figli all’uscita. Nessun nuovo campo persistente per Connect. Collegamenti, scambi e ripristini restano in memoria.

### Collaudo assistito del 20 dicembre

Dalle 18:32 alle 18:55, codice della revisione locale `32ea2a1`, stessa terza build firmata. Collaudo tecnico diretto da Codex nel tester macOS con dati sintetici. Il titolare ha eseguito le scelte delle CLI e fornito il riscontro VoiceOver. Sedici passi superati, qui raggruppati per risultato.

| Passi | Operazione | Riscontro |
|---|---|---|
| 1–5 | Tre Claude e due Codex, due coppie. Trasferire la prima Claude dal profilo principale al secondo durante una richiesta | Segnalata la scelta nel terminale. Richiesta annullata, contesto conservato, nessun interlocutore ereditato. Altri quattro processi e seconda coppia invariati. Ricollegamento esplicito |
| 6–7 | Tornare al profilo principale con una nota in coda | Nuova scelta nel terminale e nota annullata. Sul profilo iniziale nessun collegamento riattivato da solo. Altri quattro processi invariati |
| 8–11 | Inviare una nota prima di `/new` e una prima di `/resume` nell’altro Codex | Menu segnalati. Dopo le due selezioni i processi erano gli stessi. Vecchi scambi annullati, nessun recapito alle nuove conversazioni |
| 12–14 | Riaprire dal menu di Plyloft e creare un collegamento | Il precedente avviso MCP apparteneva alla cronologia del giorno prima. Zero collegamenti all’avvio. Dopo il collegamento esplicito, nuova nota ricevuta una volta su una e precedente ancora annullata, zero su una |
| 15–16 | Leggere la linea selezionata e uscire | Il pannello di VoiceOver riporta i due nomi, collegamento bidirezionale, selezione e focus. All’uscita 16 figli, zero orfani, zero webview residue |

La prova di VoiceOver riguarda la linea selezionata. Resta da valutare la navigazione completa senza mouse. La riapertura di una conversazione e la creazione di un collegamento rimangono due azioni separate.

**Prossimi riscontri assistiti.** Mettere il Mac in stop con una richiesta aperta, riattivarlo oltre i 35 minuti e verificare la scadenza senza risposta favorevole. Servono un ambiente Windows per il percorso manuale e una valutazione separata prima di una prova con Ship attivo sul servizio esterno. Nessuna autorizzazione al rilascio deriva dai risultati del laboratorio.

### Compatibilità desktop e interruzioni

Prova tecnica in due copie private. Connect `32ea2a1` e 25 file della sperimentazione desktop di Remote sulla base `180b7785`. Impronta dei file Remote `d895438487d740af75976299555135d270a1de94e2a8f9315adbbd2fa1023c97`. Dopo la combinazione, sugli stessi percorsi, `fffe66d126936624e2494d71a8fbd6019702d7fe8b5e99b7575535bf92f8df1a`. SHA-256 della concatenazione ordinata per percorso UTF-8, byte zero e digest SHA-256 binario del file. La copia di Remote è rimasta separata. Nessuna integrazione nel ramo del prodotto.

- **Combinazione.** Tre file in comune. Git ha combinato `terminal_sessions.rs` e `Terminal.tsx`. In `pty.rs`, dopo la registrazione, è stato conservato l’avvio del collegamento seguito dal rilevamento diagnostico sotto la sua condizione di compilazione. Il rilevamento richiede macOS, debug e `test-bridge`.
- **Controlli.** `./scripts/ppvp.sh` ha superato 11 controlli su 11 nella prima copia. Nella seconda, con `test-bridge`, 113 prove mirate superate. Eseguito a parte e superato anche il test normalmente escluso con il componente firmato della terza build. Nessuna prova di comunicazione reale con dispositivi mobili.
- **Avviso di Chrome.** Lo script di avvio in Chrome segnala un errore della sottoscrizione alle novità delle CLI già presente nelle esecuzioni precedenti. Sulla stessa build, simulando per `cli_seen_take` la lista vuota prevista dal tipo del backend al posto del valore generico `null`, il messaggio scompare. Solo prova comparativa sullo script in copia.
- **Perdita del processo.** Quattro casi con client sintetici e ponte firmato terminato bruscamente dal lato del richiedente o del revisore, prima o dopo il ritiro. Nessuna autorizzazione consegnata, risposte tardive rifiutate e terzo interlocutore ancora raggiungibile. Non sono state arrestate CLI interattive.
- **Decisioni concorrenti.** In 500 prove sul coordinatore in memoria, approvazione, rifiuto e annullamento partono insieme sulla stessa versione. Una sola azione ha effetto. Le ripetizioni falliscono anche ricreando lo stato con la medesima versione numerica e una nuova richiesta.
- **Limite della scrittura futura.** Il modello sperimentale di Remote usa un destinatario inerte. Creando un’attesa Connect dopo aver preparato l’invio, se il modello non vede la nuova attesa scrive e il normale invio locale la annulla. Comunicando il cambiamento prima dell’invio, zero byte e attesa intatta. Nessuna ripetizione automatica dopo un errore di conferma. Prima di abilitare la scrittura remota, il Mac dovrà verificare insieme destinatario, conversazione, versione e attesa nel momento in cui accetta l’azione. Annullamento, invio e permessi della CLI restano distinti.

Le quattro prove supplementari sono esperimenti isolati. Non fanno parte della suite ordinaria o della versione distribuita.

### Leggibilità e riconnessione

| Riscontro | Raccomandazione prima di estendere l’interfaccia |
|---|---|
| Un menu Codex può mostrare `Your turn` nella griglia mentre Connect indica `1 in terminal`. Il canvas riconosce `menuInView`, la riga di stato ordinaria riceve solo la domanda rilevata | Mostrare `Check terminal menu` anche nella scheda della griglia, mantenendo la precedenza di domande e permessi specifici |
| `Codex changed` resta visibile se rimane aperta una scheda esclusa, anche con una nuova coppia funzionante | Indicare il numero e i nomi delle schede escluse, con accesso alla scheda interessata. Conservare il ricollegamento esplicito |
| Il titolo di una chat ripresa può riflettere il testo iniziale e due conversazioni possono avere titoli quasi identici | Mostrare un identificatore breve stabile della scheda e il provider accanto al titolo. Non usare il titolo come prova di identità |
| Una chat può aspettare pareri diversi e richiedere contemporaneamente una scelta nella CLI | Nella futura vista mobile distinguere le richieste da decidere, gli agenti che devono ancora rispondere, il ritiro, il controllo dei prerequisiti e la ricevuta. Contare una sola decisione per gruppo e mantenere separato l’intervento sul Mac |

Proposte delle 19:49. Il [collaudo serale](#matita-compare-e-primo-utilizzo) documenta gli interventi successivi sul desktop. La proposta per la vista mobile rimane separata.

### Carico nativo su quindici shell

Terza build macOS, finestra reale del tester, quindici processi zsh nel laboratorio. Per ogni terminale un comando calcola un marcatore numerico diverso a ogni giro, così il testo digitato non contiene già il risultato. Il confronto finale incrocia le operazioni registrate dal tester e la cronologia di ogni singola shell. Sono esclusi il riscaldamento e le operazioni che il pilota non ha inoltrato al tester.

| Misura | Esito |
|---|---|
| Invii fra 19:04:52 e 19:46:40 | 623 comandi distinti, 623 risultati unici nella shell attesa. Zero marcatori in una shell diversa. Due giri parziali, di sei e due comandi, inclusi nel totale |
| Controllo dei tempi | **Fallito**. Tre richieste di digitazione con Invio oltre 15 secondi e una lettura dei processi oltre 30 secondi. Tutti e tre gli invii erano poi visibili una sola volta. Recuperata anche la lettura dei processi |
| Digitazione e Invio separati | 375 operazioni delle 623, nessun altro timeout di digitazione. Nessun reinvio delle operazioni precedenti |
| Processi | Stessi quindici figli in tutti i 46 campioni dalle 19:02:44 alle 19:47:57. Uscita in laboratorio con zero orfani e zero webview residue |
| Memoria residente e CPU | Processo principale da 135.584 a 167.360 KiB e 23,01 secondi CPU nell’intervallo. Somma delle shell da 26.608 a 60.384 KiB. WebKit escluso |

Il rapporto del tester registra cinque passi superati e uno fallito. L’invio combinato del tester usa un timer nella pagina per distanziare Invio dalla digitazione. La lettura dei processi interroga macOS. Durante il collaudo la finestra è stata anche in secondo piano e la macchina ha sostenuto altre compilazioni. Le misure non isolano la causa dei ritardi. Prima di attribuirli al prodotto, confrontare con un Mac scarico e la stessa finestra sia in primo sia in secondo piano. Se il tester supera il tempo massimo, verificare sempre il risultato nel terminale prima di un altro input.

Questa misura copre PTY, griglia e instradamento dell’input. Il carico nativo con quindici agenti contemporanei, la memoria complessiva con WebKit e lo stop fisico oltre la scadenza non sono stati provati.

### Matita, Compare e primo utilizzo

20 dicembre, sera. Prosecuzione Direct su `feature/connect-181`, dalla revisione `32ea2a1`. I controlli usano dati sintetici e il tester diretto da Codex come concordato con il titolare. Nessun ambiente reale di progetto e nessuna pubblicazione.

**Nome della conversazione.** Prima della correzione, due prove distinte restituivano il vecchio titolo della CLI dopo una modifica con la matita. La prima simulava una lettura iniziata prima della modifica. La seconda usava due cartelle Claude e una copia con il titolo precedente. Ora l’interfaccia ignora la risposta superata per il titolo e conserva gli aggiornamenti di identità. Il registro conserva l’ultimo nome scelto mentre attende che compaia nel file della conversazione. La conferma richiede la lettura del titolo effettivo. Il solo invio del comando non basta. Il campo facoltativo `awaitingName` manca nei file precedenti e vale falso per impostazione iniziale. Non modifica gli identificatori di Connect né avvia comandi.

- 56 test del registro superati. Il caso aggiunto verifica passaggio su un secondo profilo, copia con titolo vecchio, chiusura, offerta di riapertura, Resume, Cronologia, ritorno sul primo profilo, nuova rinomina esplicita nella CLI dopo la conferma, nome automatico e selezione di un’altra chat già nominata.
- 281 test mirati dell’interfaccia superati sulla quarta build. Una rinomina in attesa viene scartata passando a una diversa conversazione già nominata. Verificati anche la barra Compare, la scelta degli account, i menu, gli avvisi e i numeri delle schede.
- Dopo una chiusura con bozza, il nome nella CLI può rimanere precedente a quello locale. Il tester ha verificato la differenza, con la bozza rimasta intatta e senza invio. Se la CLI non registra mai il nome, il registro continua a preferire la modifica locale finché non viene confermata oppure si sceglie il nome automatico. I nomi già persi prima di questo intervento non vengono ricostruiti.

**Perché tenere Compare.** Per un passaggio occasionale, il titolare può scegliere un estratto, includere la propria domanda, modificare o annullare una modifica e controllare l’invio anche in due coppie, senza abilitare Connect. Serve anche quando i terminali sono già aperti. Il ritorno dal canvas alla barra aperta conserva la selezione. Per richieste continuative e pareri multipli resta il canvas di Connect.

**Primo utilizzo.** Durante il collaudo la quarta build indicava Connect attivo anche con tre chat in modalità manuale. Due nuove sessioni, una per CLI, hanno poi verificato gli strumenti con `ply_connect peers`. Nella revisione successiva il pannello conta gli strumenti disponibili, spiega la modalità manuale e propone un messaggio copiabile solo quando la chat supporta la configurazione. Il pulsante di apertura porta in Focus. Incollare e inviare spetta al titolare. L’indicatore di disponibilità non promette che una chat inattiva risponda da sola.

**Griglia e canvas.** Il numero è un riferimento visivo temporaneo della scheda e rimane durante il riordino, la rinomina e Continue on. Non è un indirizzo di consegna. Per ritrovare una chat dopo il riavvio si usa il nome. Le domande specifiche precedono i menu generici. L’elenco delle chat escluse da Connect permette di raggiungere il terminale corretto senza ricreare collegamenti. Nelle schede strette lo stato del collegamento ha una riga dedicata. I selettori lasciano spazio alla freccia con i nomi lunghi. I messaggi in coda sono distinti dai pareri attesi.

**Evidenze locali su macOS.** Rapporti del tester in `~/ply-build/app-walks/`, con suffisso `-docs-plans-connect-validation-md-connect/report.md`. Collaudi tecnici diretti, senza revisore esterno.

| Avvio del 20 dicembre | Prova | Risultato |
|---|---|---|
| 20.20.03 | Due Claude, Codex, matita, Compare, canvas e uscita | 5/5, sette processi figli, zero orfani |
| 20.22.48 | Riapertura, chat avviate prima e dopo Connect, nome locale con bozza, uscita | 6/6, dieci figli, zero orfani |
| 20.34.39 | Riapertura con bozza e trasferimento su Main | 4/5. La scheda segnalava il menu, la barra laterale diceva che Claude stava lavorando. Sette figli, zero orfani |
| 20.50.50 | Riavvio su Main, configurazione, verifica degli strumenti e ritorno su Connect Test | 7/8. Nome, strumenti e scelta nella barra verificati. Dopo la copia, ritardo fra scheda e barra nel ritorno a `Your turn`. Dieci figli, zero orfani |
| 21.05.48 | Candidata aggiornata, riapertura su Connect Test, Resume, tre chat e turno di prova | 5/5. Nome invariato anche nel prompt di Claude. Scheda e barra concordi durante il turno e al ritorno al prompt. Sette figli, zero orfani |

**Dopo i due riscontri sulla barra.** Tre test hanno riprodotto il primo difetto. La scheda condivide la segnalazione del menu di configurazione di Claude con la barra per il solo terminale interessato. I test mirati sono passati (181). Nel secondo trasferimento la barra e la scheda segnalavano entrambe `Claude setup needs you`. Al ritorno al prompt, dopo la scomparsa della richiesta, la scheda diceva `Your turn`, mentre la barra riportava ancora `working` per oltre venti secondi. Una prova con orologio della finestra sospeso e nessuna nuova lettura ha riprodotto il ritardo. Ora la barra si aggiorna alla stessa scadenza della scheda, con un solo temporizzatore condiviso tra le righe. Le 131 prove mirate sono passate, incluso il caso che falliva. I gruppi di test si sovrappongono.

**Limiti della verifica UX.** Le gallerie locali sono state realizzate con componenti reali e conversazioni simulate. Le prove con CLI reali hanno verificato il passaggio da zero a una chat pronta su tre dopo la verifica nella singola chat, senza collegamenti creati. Per valutare la comprensione serve ancora una prova senza istruzioni con chi non conosce Connect. Chiedere di passare una risposta una volta, collegare due chat per revisioni successive e riconoscere a chi spetta la prossima mossa con una richiesta in coda. Osservare il primo clic, le esitazioni e l’esito. Controllare in particolare se si confondono strumenti disponibili e ascolto attivo.

**Controlli finali.** La prima esecuzione di PPVP ha dato 10/11 per una spaziatura fissa. Sostituite due spaziature con le misure del tema. PPVP 11/11 sulla revisione precedente all’ultima correzione della barra. Sul codice finale, invariato il backend, ripetuti i controlli interessati. TypeScript, lessico e stile, comandi registrati e nome del prodotto superati. Interfaccia, 393 file e 4.763 prove superate, più il fallimento intenzionale del test dell’infrastruttura in `harness.test.tsx`. Build ordinaria senza ponte, controlli del pacchetto, caricamento separato Markdown, avvio React in Chrome e build di prova firmata superati. L’avvio in Chrome segnala anche un errore estraneo a React. Nel simulatore manca la risposta di tipo elenco per `cli_seen_take`. Ripetendo sullo stesso pacchetto con il solo elenco vuoto per quel comando l’errore scompare. Nessuna modifica al simulatore o alle notifiche in questo ciclo.

**Copertura residua.** La correzione del ritardo è verificata con orologio sospeso nel test automatico e con un turno reale dopo il riavvio. Non è stato richiesto un terzo trasferimento dopo la modifica del temporizzatore. In Resume possono coesistere più copie della stessa chat con nome identico, distinte da profilo e orario. Non accorparle automaticamente. Restano le prove della matrice, in particolare Windows, stop fisico oltre la scadenza e tempi del collaudo sotto carico. Prima di pubblicare va allineata anche la guida del sito.

### Secondo ciclo di usabilità

20 dicembre 2026 · Direct da `6f7b70c`. Solo interfaccia, test e guida. Restano invariati il canale di consegna, i permessi, le identità e i dati salvati.

**Resume.** Con il focus sulla seconda riga, Invio poteva aprire la prima. Il test ha restituito `copy-0` al posto di `copy-1`. Ora focus, selezione e apertura concordano. Le conversazioni con lo stesso nome hanno un numero nella lista, oltre al profilo e all’orario. La dicitura *Most recent* richiede un orario strettamente più recente. Nessun accorpamento delle copie e nessun nuovo identificatore persistente.

**Primo collegamento.** Dopo la verifica in una chat, se la scelta è univoca, il pannello propone la seconda chat da configurare oppure apre la bozza con l’altra chat pronta. La creazione richiede ancora l’argomento e una conferma. *Listening* conta le chat effettivamente in ascolto e distingue questa condizione dalla disponibilità degli strumenti. *Mute session* descrive le conseguenze prima di chiedere il clic che annulla scambi e deleghe.

**Messaggi.** La barra e l’elenco mostrano prima le decisioni della persona, poi le attese dalla più vecchia, con un solo conteggio per richiesta di gruppo. Il clic porta al messaggio. *New message* porta al modulo. Scorre il pannello e la selezione del mittente resta indipendente. L’aggiornamento della coda preserva il testo nel modulo aperto. Cambiare scheda o identità può ancora azzerare la bozza.

**Prove.** Superati 238 test mirati in dieci file prima dell’ultima correzione di stile. Undici viste dei componenti reali in Chrome, con dati sintetici, temi chiaro e scuro e larghezze fra 900 e 1320 pixel. Verificati anche Tab in Resume e la posizione della pagina durante i salti nel pannello. Il primo PPVP ha rilevato due pulsanti principali nello stesso componente (10/11). La scorciatoia ha ora il solo bordo. *Create link* conserva l’enfasi. Il controllo dedicato è passato. Sulla candidata corretta PPVP ha superato 11/11 controlli con il server di sviluppo spento. La prova in Chrome riporta ancora l’errore non React di `cli_seen_take` nel simulatore descritto sopra. Nessun campo salvato è cambiato in questo ciclo. Il confronto delle modifiche a `src` e `src-tauri` fra copia di collaudo e copia di compilazione non ha rilevato differenze.

**Plyloft Test su Mac.** Rapporto tecnico diretto da Codex `2026-12-20-213005-docs-plans-connect-validation-md-connect`, 7/7. In Connect Lab la riapertura ha mostrato le tre copie di Review 205 B. Con le frecce e Invio si è aperta la più recente su Connect Test. Aperta anche Checks 206 in Codex. Il tester ha inviato il testo di verifica ai due prompt vuoti senza passare dagli appunti. *Tools ready* è passato da 0/2 a 1/2 e infine a 2/2 con *Listening* a zero. La bozza annullata ha lasciato zero collegamenti, la seconda salvata ne ha creato uno senza delega. La nota sintetica in coda risultava in uscita e in entrata con zero ricevute. Il salto alla nota e l’annullamento confermato hanno mantenuto la bozza successiva. Rimossi lo scambio attivo e il collegamento di prova. All’uscita otto processi figli, zero orfani e zero webview residue. Questa prova riguarda l’attesa e l’annullamento. Non dimostra la consegna a una chat inattiva.

**Da valutare.** Con cinque chat, finestra da 900 pixel e pannello aperto, la mappa di prova scende al 50%. Verificare una vista con nome e stato leggibili e dettaglio su selezione. Serve ancora una prova senza istruzioni con un nuovo utilizzatore. Restano i limiti di piattaforma e carico descritti sopra.

### Consolidamento notturno del 20 dicembre

Esecuzione Direct su copie del ramo locale `feature/connect-181`, partenza `371d845`. I test dei componenti usano dati sintetici. Il tester macOS usa il solo Connect Lab. Nessuna convalida formale con un agente Claude esterno. Nessun rilascio, aggiornamento del sito o cambio di versione.

**Mappa.** A 900 × 590, con cinque chat e pannello aperto, la scala è circa 0,50. I nomi passano da circa 7 a 13 pixel, gli stati da 5,5 a 11 e il pulsante da 16 a 23. Le schede mostrano il nome anche abbreviato, il profilo e lo stato. La selezione permette di leggere il riepilogo. La freccia centrale indica l'attività, le estremità indicano le direzioni consentite. La prova in Chrome a 15 chat ha riprodotto un clic sulla freccia di Security checks che apriva Checkpoint 14. La zona trasparente della linea successiva copriva la freccia. Ora le frecce sono disegnate sopra tutte le linee, mantenendo un solo pulsante da tastiera per collegamento. Il test sull'ordine SVG prima falliva e ora passa. Verificati clic nel punto precedente, Tab e Invio, doppio clic nel test del componente. Con 10 e 15 sessioni simulate, centro di ogni + e centro di tre indicatori di attività raggiungibili a 900, 1160 e 1600 pixel con dettagli e a 1160 senza dettagli. A 15 chat e 900 pixel la panoramica al 32% rimane piccola, circa 8,4 pixel per il nome. Usare lo zoom o nascondere i dettagli.

**Pannello.** Riprodotte cinque regressioni nelle prove mirate prima della correzione. La conclusione tardiva di un invio può svuotare solo la bozza inviata. Non azzera un messaggio modificato nel frattempo o un modulo riaperto. Il salvataggio di una coppia non chiude il modulo di un'altra. Cambiando le richieste interessate da una sostituzione o da uno scollegamento si perde la conferma precedente anche a parità di numero. Il controllo della versione sul lato Rust rimane attivo. I campi sono locali al modulo. Uscire dal modulo o cambiare identità può ancora far perdere il testo. Nessuna nuova persistenza.

**Interruzioni e regressioni.** Verificato con orologio simulato il salto alla scadenza e all'indietro. Una decisione delegata favorevole ancora da consegnare scade insieme all'ascolto. La vecchia ricevuta e il vecchio identificatore non consumano il nuovo ascolto e non riaprono la richiesta. Dieci test isolati per 50 giri, 500 esiti positivi, inclusi conflitti sulla stessa versione, revoca, ritorno al titolo automatico, matita e sincronizzazione fra profili Claude. I test su profili temporanei integrano la precedente prova assistita di andata e ritorno. Il confronto con 1.181.0 ha incluso l'avvio e la chiusura delle PTY, la revoca prima di un cambio account, i nomi e il canale comune delle notifiche. Compare conserva il suo uso per un singolo inoltro manuale anche senza collegamento. Nel simulatore Chrome `cli_seen_take` restituisce una lista vuota di avvisi come previsto dal contratto IPC. Il comando reale è invariato.

**Carico prolungato, rapporto tecnico 2026-12-20-221422.** Esito **fallito sui tempi**, 5 passi superati su 6. Build firmata di laboratorio con il primo adattamento del canvas, prima delle ultime correzioni al pannello e alle frecce. Finestra macOS attiva o nascosta, compilazioni contemporanee. Le shell zsh verificano griglia, PTY e isolamento degli input. Non partecipano al protocollo fra agenti.

- Dalle 22:15 alle 23:03, 810 risultati su 810, nessun duplicato o risultato in un'altra shell. Il comando calcola un identificatore che non è già nel testo digitato. Controllo a ogni giro e rilettura finale per terminale, con finestre sovrapposte per le cronologie più lunghe.
- Nei giri interi 175 comandi con Connect spento su 5, 10 e 15 shell, 630 con Connect attivo su 15 shell. Mediana 722 ms, 95° percentile 860 ms. I tempi comprendono il controllo del processo, l'invio e l'audit del tester. Non misurano il tempo di risposta di una chat. Un invio in primo piano ha impiegato 30,619 secondi. Il tester aveva già registrato l'azione prima del timeout dell'audit. Due letture di audit senza esito alle 22:16:00 e 22:22:39, entrambe dopo 30 secondi.
- Cinque comandi aggiuntivi nel giro interrotto, esclusi dalle statistiche dei tempi. Alle 22:51:28, su una finestra nascosta, il ponte è scaduto dopo 15 secondi durante la digitazione in shell 5, con Invio separato. Il comando era già presente. Verificato il testo e inviato solo Invio. Il ritardo non è quindi spiegabile con il solo timer che separa testo e Invio nella modalità combinata.
- Tre pause prima di iniziare un giro perché il controllo richiedeva esattamente le stesse quindici shell e nessun altro figlio. Al ricontrollo gli stessi PID erano presenti. 31 campioni esterni ogni 28 secondi e 2.341 campioni successivi ogni 250 ms senza perdita di una shell. Alle 23:05:15 era visibile anche un figlio git transitorio. Questa è una possibile spiegazione per i controlli stretti, non una conferma della causa precedente.
- Nei 36 campioni prolungati con finestra nascosta, RSS principale da 147,0 a 144,2 MiB, shell intorno a 42,3 MiB. Somma di WebContent, GPU e Networking attribuiti al tester da 332,9 a 504,8 MiB. Crescita da approfondire con una prova comparativa a parità di contenuti e durata. RSS può contare pagine condivise più volte. Questi dati non dimostrano né escludono una perdita di memoria. All'uscita quindici figli, zero orfani e zero WebView residue.

**Candidata finale.** La prima esecuzione PPVP ha dato 10/11. Lo spostamento degli indicatori sopra le linee ha invalidato il selettore della durata in `connectWorkspace.test.tsx`. Il test ora confronta anche la durata visibile con quella nel nome accessibile, prima e dopo l'aggiornamento. Passati 59 test mirati nei tre file di mappa, pannello e workspace. Ripetuto PPVP completo sulla copia aggiornata, **11/11**, compreso avvio senza errori in Chrome, compilazione frontend senza ponte del tester e test Rust. Sulla build macOS con ponte, 46 test Rust di Connect superati. Il test separato di connessione e disconnessione fra processi MCP ha usato il binario firmato della candidata. Dopo la firma è cambiato soltanto un test dell'interfaccia, oltre al rapporto. Verificata la corrispondenza dei file di produzione fra le copie.

- **2026-12-20-230657, 5/5.** Sulla candidata finale ripetute le prove brevi con finestra attiva e nascosta, 50 comandi su cinque shell, 40 su dieci e 210 su quindici. 180 con Connect spento, 120 acceso. Risultati corretti 300/300. Mediana 443,5 ms, 95° percentile 738 ms, massimo 795 ms, nessuna scadenza. Su quindici shell la somma RSS dei tre processi WebKit era già 563,2 MiB prima dell'attivazione, 594,3 alla fine. Quindici figli, zero orfani e zero WebView residue.
- **2026-12-20-231517, 8/8.** Riapertura della più recente di tre chat Claude con lo stesso nome, Lab · Review 205 B su Connect Test, poi Lab · Checks 206 in Codex. Controllo degli strumenti eseguito da entrambi, due sessioni pronte e nessuna in ascolto. Selezione dal +, bozza bidirezionale, salvataggio senza delega, nota sintetica in uscita e in entrata anche sulla linea. Zero ricevute come previsto. L'annullamento confermato ha preservato il testo successivo nel modulo. Scollegamento, spegnimento, due inversioni in Compare, nessun inoltro e prompt liberi. Otto figli, zero orfani e zero WebView residue. La prova verifica coda e annullamento. Per l'effettiva ricezione con ascolto attivo vedere le prove precedenti.

**Controllo prolungato sulla candidata, 20–21 dicembre.** Due nuovi avvii della stessa app firmata su Mac senza le compilazioni parallele del primo test. In entrambi i casi 15 shell zsh, finestra nascosta, 36 giri di 15 comandi a intervalli di circa 62 secondi. Nessun caricamento di agenti. Due pause per sessione fra i giri 9 e 10 e fra 19 e 20. Il controllo del laboratorio si è fermato prima dell'invio alla comparsa di processi Git temporanei. Verificati i PID delle quindici shell e proseguito con identificatori nuovi. Durata di ciascuna prova di input superiore a 35 minuti. Per ogni giro confronto tra i marcatori calcolati e le ultime otto righe di ciascuna shell. Nessun risultato mancante o ripetuto rilevato.

| Misura | Connect spento | Connect acceso |
|---|---:|---:|
| Rapporto tecnico | 2026-12-20-232201 | 2026-12-21-000433 |
| Risultati nella shell attesa | 540/540 | 540/540 |
| Timeout dell'input | 0 | 0 |
| Tempo mediano del tester | 390,5 ms | 392,5 ms |
| 95° percentile | 745 ms | 746 ms |
| Massimo | 759 ms | 755 ms |
| Processo principale, RSS iniziale e finale | 166,2 → 166,3 MiB | 164,9 → 165,0 MiB |
| WebKit, somma RSS iniziale e finale | 414,7 → 577,4 MiB | 419,3 → 578,0 MiB |
| WebKit dopo circa 3 minuti senza altri input | 574,8 MiB | 577,9 MiB |

WebKit cresce anche a Connect spento. La differenza a fine carico è inferiore a 1 MiB e quella al 95° percentile è di 1 ms. Questa prova non evidenzia un rallentamento apprezzabile attribuibile all'attivazione di Connect sulla griglia di sole shell. Queste due prove consecutive non misurano il costo di quindici agenti collegati. Il timeout della pagina con le compilazioni in parallelo rimane senza causa accertata. Non ripetere automaticamente una digitazione se manca la risposta del tester.

Ciascun collaudo ha superato 4/4 passi, con 15 figli prima della chiusura, zero orfani e zero WebView residue.

**Decisione consigliata.** Candidata locale per una prova privata su Mac. Prima della distribuzione generale verificare la sospensione fisica oltre 35 minuti con il titolare, il percorso manuale Windows e la lettura VoiceOver dopo la modifica del disegno SVG. Includere una prova di primo utilizzo senza istruzioni. Tra i casi aperti della matrice rimangono il carico con quindici agenti, il funzionamento sotto forte carico concorrente e l'interazione diretta con Ship. La simulazione della scadenza, i processi MCP firmati e le shell non sostituiscono queste prove. Riesaminare i testi e sincronizzare la guida sul sito prima di pubblicare.

## Identità e decisioni del 21 dicembre

**Prima delle modifiche, LAB-21–27.** Sulla base locale `0245680` il collaudo
diretto ha coperto 21 passi in Connect Lab con tre Claude e due Codex.
Il titolare ha approvato e respinto richieste dopo i pareri. Un primo
risveglio di Claude ha richiesto un chiarimento, quello successivo è
riuscito senza intervento. La delega singola si è esaurita con LAB-24.
LAB-25 è tornata al titolare. Su LAB-26 l'obiezione del secondo revisore
ha fermato il richiedente, che non ha ricevuto il motivo. Su LAB-27 è
servito chiarire a F quale ID corrispondesse a D. Uscita con 19 processi
osservati e zero orfani. Questo collaudo ha motivato il ciclo successivo.

**Verifiche automatiche sulla modifica.** 351 test in 15 suite di interfaccia
inclusi Compare, nomi e cambio account Claude. 49 test Rust di Connect e
9 del ponte MCP. Il test di integrazione escluso dalla corsa ordinaria è
stato eseguito separatamente con i processi compilati e il socket locale.
Con due pareri discordanti il richiedente riceve solo l'obiezione con
il suo autore. Il motivo facoltativo del titolare è coperto anche nel caso
in cui riprenda il controllo prima della consegna. Revoca e scadenza
impediscono la consegna dei dettagli ancora in attesa.

**Nuova build firmata, laboratorio macOS.** Collaudo tecnico diretto da
Codex con una chat Claude su Main e una Codex 0.179.0. Nessuna autorizzazione
di terminale, pubblicazione o operazione su un progetto reale.

- Le due chat aperte dopo l’attivazione hanno mostrato entrambe gli strumenti
  pronti. Nomi assegnati con la matita, ruolo Orchestratrice salvato su A.
  Partendo da A verso D, il modulo ha richiesto la scelta del revisore.
  Selezionando A, il riepilogo ha indicato una richiesta da D ad A.
- LAB-28. D ha individuato A per nome e ruolo fra i collegamenti. A ha
  verificato l’ID di D. Argomento `Ordine di rilascio`, domanda distinta
  `LAB-28 Possiamo procedere nel piano simulato?`, commit del laboratorio
  `a16236e`. D ha ricevuto il parere favorevole senza clic del titolare.
  Claude ha interpretato LAB-28 come prefisso. Nelle prove seguenti il
  controllo richiesto a Claude ha indicato il testo completo.
- LAB-29. A ha verificato l’ID di D, il testo completo, l’argomento e il commit.
  D ha ricevuto `rejected` e la motivazione «LAB-29 manca la prova di rollback».
- LAB-30. Parere di A favorevole sulla stessa coppia e lo stesso commit.
  Con la delega esaurita D è rimasto fermo. Il badge della griglia ha aperto
  Messages con la decisione in sospeso e la domanda distinta dall’argomento.
  A 10 minuti e 7 secondi la barra indicava `1 for you` e `1 over 10m`.
  La linea identificava la coppia in attesa. Una sola richiesta aperta.
  Dopo il rifiuto confermato dal titolare, lo storico e Codex hanno mostrato
  lo stesso testo «Prima serve il collaudo su iPad». D ha riportato
  `rejected` ed è tornato al prompt. Durata del turno 31 minuti e 47 secondi.
  Messages a zero. La scelta è arrivata prima della scadenza.
- Uscita dal menu di Plyloft Test. Otto processi figli osservati, nessun
  orfano e nessuna WebView residua. Rapporto tecnico diretto del 21 dicembre,
  avvio 09:23:43, 9 passi superati su 9. Questa prova non include lo stop
  fisico prolungato, la verifica Windows o un nuovo cambio di account reale.

**PPVP.** La prima esecuzione ha superato 10 controlli su 11. Il controllo
dei dialoghi nativi ha rilevato `confirm()` in un nuovo test del pannello.
Rinominata la funzione locale che cerca il pulsante, senza modifiche al codice
dell’app né alle regole del controllo. Passati i 9 casi sui dialoghi e i 30
del pannello. Seconda esecuzione completa 11/11, incluso l’avvio in Chrome.
La build di prova e quella verificata condividono lo stesso codice prodotto.
Questo ciclo non cambia formato dei dati né avvio delle PTY. La regressione
del cambio account è coperta dai test automatici. Il trasferimento reale
di Claude era stato verificato nel ciclo precedente.

### Release notes draft for review

**Why**

Coordinating several Claude Code and Codex sessions meant passing updates by hand and remembering who was still waiting.

**What**

In Terminals, open Connect to see which sessions need your attention. Enable it before opening new chats on a supported Mac. Drag the plus sign from one chat to another, check the direction and topic, then create the link. Ask for feedback from one or several reviewers. You decide by default. Choose which chat can decide on your behalf for one request or up to three in 35 minutes for the same pair, topic and commit. You can give each session a role and include a reason when you reject a request. This does not grant terminal permissions or run a release. Keep using Compare for one-off handoffs.

A name you choose with the pencil stays with the conversation when Claude copies it to another account. Resume shows the account and recent activity to help you tell similar conversations apart. Session notifications on macOS now use the same delivery system as the permission prompt.

**Verification and limits**

Tested with synthetic conversations on macOS. The experimental tools target Claude Code 2.1.353 and Codex 0.178.0 or 0.179.0. Use manual copy on Windows, with other versions, or in terminals opened before enabling Connect. A ready chat may still need a turn to receive messages. Timed listening stops after six messages or 35 minutes, whichever comes first. Links and pending exchanges live in memory. Recheck connections when you restart or change conversations.

## 24 dicembre · Codex 0.180.0 e Windows

- **Versioni ammesse su Mac:** Claude Code 2.1.353 e 2.1.358, Codex 0.178.0, 0.179.0 e 0.180.0. Su Windows resta la copia manuale, ora dichiarata nel pannello e nell’introduzione.
- **`/new` in Codex 0.180.0:** il collegamento si chiude (due prove su due). Codex riavvia il componente degli strumenti, che Plyloft accetta una sola volta per terminale. Per riaverli si chiude e si riapre la chat.
- **`/resume` in Codex 0.180.0:** il processo tiene aperto in scrittura anche il file della conversazione precedente per 60 secondi, misurati a intervalli di 2 secondi. Finché i file sono due Plyloft non sceglie. Il titolo giusto è arrivato 61–65 secondi dopo la scelta in quattro prove su quattro. Passando subito da una conversazione a un’altra, il titolo della prima non è mai comparso.
- **Limite della prova:** il riconoscimento arriva quando Codex lascia il file, anche senza `/status`. La ripetizione del controllo di `/status` è coperta solo dai test automatici.
