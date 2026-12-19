"use client";
import { useState, useEffect, useRef, useMemo, useCallback, type ReactNode, type FormEvent, type SyntheticEvent } from 'react';
import { Activity, LayoutDashboard, Package, Factory, ClipboardList, History, Settings2, ArrowRight, Plus, Search, ChevronRight, X, Check, ScanLine, Box, Wheat, Truck, Undo2, Download, CircleHelp, ShieldCheck, CircleAlert, Cable, Save, Menu, RefreshCw, Camera, CheckCircle2, FileText, Ban, PackageMinus, MoreHorizontal, Clock, ArrowDownToLine, TriangleAlert, PenLine, Tablet, FlaskConical, PanelLeftClose, PanelLeftOpen, Play, Pause, RotateCcw, LogOut, Gauge, FileSpreadsheet, Users, CalendarDays } from 'lucide-react';
import CommandPalette, { type PaletteAction, type PaletteView } from './command-palette';
import ProductionDay, { CorrectionsPanel } from './production-day';
import LabelPreview from './label-preview';
import OrdersPanel, { OrderCard, type OrderFilter } from './orders-panel';
import ProductionSettings from './production-settings';
import CarichiSettings from './carichi-settings';
import { atpAlerts, stateAlert } from '../lib/vehicles-view';
import LabelCatalog from './label-catalog';
import PickPrint from './pick-sheet';
import CarichiPrint, { jobOrderIds, jobPlans, rememberPlans, sheetsCount, type CarichiJob } from './carichi-print';
import { asksCustomer, pickBatch, pickExitNumber, pickPrintedCurrent, pickSheetSuperseded, sheetRows, type PickPrinted } from '../lib/pick-list';
import { BrokenScrapForm, PrepareForm } from './order-prepare';
import { brokenScrapAction, brokenToScrap, browserDraftStorage, buildConfirm, clearStoredDraft, emptyDraft, loadBlockers, needsPartialConfirm, seedDraft, sheetStatus, withLoad, type ConfirmDraft } from '../lib/load-confirm';
import { canRecord, canUse, roleNames, type Role } from '../lib/permissions';
import { initialState, applyAction, nextShipmentNumber, openOrderLines, orderChoicePending, orderShipments, orderSheetCode, orderWaitsProduction, orderToProduceTotal, orderDateText, orderDeliveryText, allocateFefo, productByScan, productionLot, productionLotDay, officeStartLot, officeLotProblem, officeTodayLotHeld, continuableLot, lotHeld, PRODUCTION_LOT_FORMAT, todayLotFor, previousLotFor, labelsFor, LABEL_PRINTABLE, productionArea, DEFAULT_SHELF_LIFE_MONTHS, activeSession, stockIndex, expiringLots, todayRome, addDays, isAuditContinuation, safeSlice, type State, type Action, type Audit } from '../lib/domain';
import { useLiveCount } from './live-count';
import { liveMessage, liveView, startBridgeWarning, startWarningReady } from '../lib/live';
import { ProductionSummaryPanel, HistoryPanel, ArchivedOrders, DevicesPanel, BackupPanel, DeviceStatusNotice, type DeviceInfo } from './operations-panels';
import { request, describeError, readWorkspaceResponse, listPending, writePending, SENDING_GRACE_MS, removePending, PENDING_STORAGE_KEY, type Pending } from '../lib/client-api';
import { staleResponse } from '../lib/response-order';
import CatalogPanel from './catalog-panel';
import InventoryImport from './inventory-import';
import CustomersPanel from './customers-panel';
import { APP_VERSION, pageOutdated, PAGE_OUTDATED_TEXT } from '../lib/app-version';
import OrderCustomer, { emptyOrderHead, orderHeadInput, orderHeadName, orderHeadProblem, type OrderHead } from './order-customer';
import CustomerImport from './customer-import';
import { LotRecallDialog } from './lot-recall';
import ReturnSignPrint, { ReturnDocFields, ReturnLotFields, type ReturnSignJob } from './return-sign';
import StockByProduct from './stock-by-product';
import { lateInCell } from '../lib/late-stock';
import OrderDemand from './order-demand';
import { orderDemand } from '../lib/order-demand';
import LogoPreparationPanel from './logo-preparation-panel';
import { buildTrialState, readTrialState, trialFileName, TRIAL_ACTOR, TRIAL_STORAGE_KEY } from '../lib/trial';
import { blockReadyLimit, confirmUndoPlan, confirmUndoText, blockReadyOrders, blockReadyTaken, knownAreas, openBroken, orderPalletsText, SHEET_MISSING_TEXT, SHEET_REPRINT_TEXT, planMark, TS_FIXES_MAX, TS_FIXES_WARN, type OrderPallet } from '../lib/domain';
import { newOrderNeed, orderPalletsInfo } from '../lib/pallet-config';
import { OrderPallets, OrderPalletsDialog, orderPalletsBlock } from './order-pallets';
import { TsDialog } from './ts-dialog';
import { foldSearchText } from '../lib/item-search';
import { eveningCheck, EVENING_LISTS } from '../lib/ts-flow';
import CalendarPanel, { type CalendarPick } from './calendar-panel';
import { calendarNote } from '../lib/calendar';
import LoadsPanel from './loads-panel';
import { cachedDayLoads, loadsHeading, openStopsCount } from '../lib/loads-view';
import { DispatchForm } from './order-dispatch';
import { FLOW_STEPS, orderFlow, type OrderFlow } from '../lib/order-flow';
import { flowAlerts, flowTitlePrefix, type FlowAlert } from '../lib/flow-alerts';
import { altPending, tsMancanze, tsMancanzeDiOrdine, type Dove } from '../lib/ts-mancanze';
import { ITALIAN_VALIDITY, missingFieldText } from './form-validity';
import { orderLoadDay, stopKeyOf } from '../lib/day-loads';
import { CustomerRefFields, DocFixFields, EpalFields, FailedFields, SwapLotFields, TsIssueFields } from './order-fix';
import { FixLotFields } from './order-fix-lot';
import { PalletsFixFields } from './order-pallets-fix';
import { NotLeftHost } from './order-not-left';
import { dispatchAction, dispatchMessage, fixAction, FIX_KINDS, type FixKind } from '../lib/dispatch-input';
// Pedane (P1, 15/12/2026): riquadro in Magazzino dietro l'interruttore. La pagina Cella dell'iPad è /cella, con il suo pacchetto
// leggero (cella leggera, 17/12/2026): #cella porta lì.
// Cerca il lotto (P8): tasto fisso in alto a destra, parola da lib/pedane-parole.ts.
import { PEDANE } from '../lib/pedane-parole';
import PedaneMagazzino, { PedaneNate } from './pedane-magazzino';
// Pedane (P3, 15/12/2026): Fogli pedana da stampare, blocchetto PEDANA NUOVA e cartelli, in Magazzino.
import PedaneCoda from './pedane-coda';
// Magazzino dal vivo (P11): pagina dell'ufficio in sola lettura, voce di menu dopo Carichi solo a interruttore acceso.
import MagazzinoVivo from './magazzino-vivo';
import { PALLET_SWITCH_HASH, palletsOn } from '../lib/pallets';
import CarryoversPanel, { CarryoverChoices, carryInput, carryProblem, carryRestEmpty, carryRestRows, carryRows, carryTaken, customerCarryovers, type CarryChoices } from './carryovers-panel';
type View = 'overview' | 'inventory' | 'production' | 'orders' | 'calendar' | 'loads' | 'magazzino-vivo' | 'customers' | 'history' | 'settings';
/** «DDT 305 (2026)»: il documento di un gruppo di resi (returnDoc 'DDT|305|2026'). */
function returnDocText(key: string): string { const [kind, number, year] = key.split('|'); return `${kind === 'FA' ? 'la fattura' : 'il DDT'} ${number}${year ? ` (${year})` : ''}`; }

type Modal = {
    type: string;
    id?: string;
    /** «Correggi un’uscita»: la finestra della partenza parte dalla correzione dell'ultima uscita. */
    mode?: 'correzione';
    /** Scarto del cartone rotto (F3): uscita e lotto della voce da scartare. */
    broken?: { n: number; lotId: string };
    /** «Correggi le pedane» aperta da un avviso (F8a): l'uscita da aggiornare. */
    exit?: number;
} | null;
/** Chiave dell'accensione della stampa automatica nelle operazioni in sospeso (stessa forma di act()). */
const LABEL_PRINT_ON_KEY = JSON.stringify({ type: 'settings.update', settings: { labelPrint: 'automatica' } });
type WorkspaceResponse = {
    state: State;
    version: number;
    error?: string;
    code?: string;
    duplicate?: boolean;
    recentAudit?: Audit[];
    archive?: Record<string, number>;
    devicesEnabled?: boolean;
    role?: Role;
    /** Versione del programma sul server (lib/app-version.ts). */
    appVersion?: string;
    /** Peso dello stato operativo (lettura del server, carichi pezzo 4). */
    stateBytes?: number;
};
/** Visible save state: never shows «salvato» unless the server confirmed it. */
type SaveStatus = { kind: 'idle' | 'saving' | 'saved' | 'uncertain' | 'failed'; at?: number };
const saveLabel: Record<SaveStatus['kind'], string> = { idle: '', saving: 'Salvataggio in corso…', saved: 'Salvato', uncertain: 'Da verificare', failed: 'Non riuscito' };
const navigation = [
    { id: 'overview', name: 'Panoramica', icon: LayoutDashboard }, { id: 'inventory', name: 'Magazzino', icon: Package },
    { id: 'production', name: 'Produzione', icon: Factory }, { id: 'orders', name: 'Ordini', icon: ClipboardList },
    { id: 'calendar', name: 'Calendario', icon: CalendarDays },
    { id: 'loads', name: 'Carichi', icon: Truck },
    { id: 'customers', name: 'Clienti', icon: Users },
    { id: 'history', name: 'Storico attività', icon: History },
] as const;
/** P11: voce «Magazzino dal vivo», solo a interruttore delle pedane acceso (dopo Carichi). */
const liveNav = { id: 'magazzino-vivo', name: PEDANE.live, icon: Activity } as const;
const viewNames: Record<View, string> = { overview: 'Panoramica', inventory: 'Magazzino', production: 'Produzione', orders: 'Ordini', calendar: 'Calendario', loads: 'Carichi', 'magazzino-vivo': PEDANE.live, customers: 'Clienti', history: 'Storico attività', settings: 'Configurazione' };
const n = (v: number) => new Intl.NumberFormat('it-IT').format(v);
/** «1 lotto scaduto», «3 lotti scaduti». */
const plural = (count: number, one: string, many: string) => `${n(count)} ${count === 1 ? one : many}`;
/** Clock read used only inside event handlers and effects. */
const nowMs = () => Date.now();
/** Per-browser preferences: menu visibility and whether the trial mode is open. */
const NAV_KEY = 'prima-colazione-menu-nascosto';
/**
 * Fogli di preparazione già mandati in stampa da questo browser (id ordine → ora e uscita): solo un promemoria, non
 * un dato del gestionale. I valori di prima, con la sola ora, valgono per l'uscita 1.
 */
const PICK_PRINTED_KEY = 'prima-colazione-fogli-stampati';
/** Uscita in corso di un ordine: quella del pronto, altrimenti la prossima. */
const exitOf = pickExitNumber;
const printedCurrent = pickPrintedCurrent;
/** Motivi dell'annullamento di un ordine o del residuo. */
const CANCEL_REASONS = ['Il cliente non lo vuole più', 'Sostituito da un altro ordine', 'Prodotto non più disponibile', 'Altro'];
const TRIAL_ACTIVE_KEY = 'prima-colazione-prova-attiva';
const NO_ARCHIVE: Record<string, number> = {};
/** Simulated counter: one carton per second, recorded every 10 like a counter reading. */
const SIM_TICK_MS = 1000, SIM_BATCH = 10;
function countIn(state: State | null, sessionId: string, cartons: number): State | null {
    const open = state && activeSession(state);
    if (!state || !open || open.id !== sessionId || cartons <= 0 || open.source !== 'manual') return state;
    try { return applyAction(state, { type: 'production.count', sessionId: open.id, cartons }, { actor: TRIAL_ACTOR }); } catch { return state; }
}
const date = (v: string, time = false) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: 'short', ...(time ? { hour: '2-digit', minute: '2-digit' } : {}), timeZone: 'Europe/Rome' }).format(new Date(v.length === 10 ? v + 'T12:00:00Z' : v));
function Empty({ icon: Icon = Box, title, children, action }: {
    icon?: typeof Box;
    title: string;
    children: ReactNode;
    action?: ReactNode;
}) { return <div className="empty-state"><div className="empty-icon"><Icon size={27}/></div><h3>{title}</h3><p>{children}</p>{action}</div>; }
function Field({ label, children, hint, wide = false }: {
    label: string;
    children: ReactNode;
    hint?: string;
    wide?: boolean;
}) { return <label className={'field ' + (wide ? 'span-2' : '')}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>; }
function DownloadFile(fileName: string, content: string, type: string) { const filename = trialFileName(fileName); const url = URL.createObjectURL(new Blob([content], { type })); const a = document.createElement('a'); a.href = url; a.download = filename; a.click(); URL.revokeObjectURL(url); }
function CameraScan({ onCode, onClose }: {
    onCode: (code: string) => void;
    onClose: () => void;
}) {
    const video = useRef<HTMLVideoElement>(null);
    const [error, setError] = useState('');
    useEffect(() => {
        let stopped = false;
        let stream: MediaStream | undefined;
        let timer: ReturnType<typeof setTimeout>;
        (async () => {
            try {
                const Detector = (window as unknown as { BarcodeDetector?: new () => { detect(source: HTMLVideoElement): Promise<{ rawValue?: string }[]> } }).BarcodeDetector;
                if (!Detector)
                    throw new Error('La fotocamera per i codici non è supportata da questo browser. Usa un lettore oppure digita il codice.');
                stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
                if (stopped) {
                    stream.getTracks().forEach(t => t.stop());
                    return;
                }
                if (video.current) {
                    video.current.srcObject = stream;
                    await video.current.play();
                }
                const detector = new Detector();
                async function scan() { if (stopped)
                    return; try {
                    if (video.current && video.current.readyState >= 2) {
                        const codes = await detector.detect(video.current);
                        if (codes[0]?.rawValue) {
                            onCode(codes[0].rawValue);
                            return;
                        }
                    }
                }
                catch { } timer = setTimeout(scan, 250); }
                scan();
            }
            catch (e) {
                if (!stopped)
                    setError(e instanceof Error ? e.message : 'Fotocamera non disponibile.');
            }
        })();
        return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()); };
    }, []);
    return <div className="notice"><div className="split"><b>Inquadra il codice dell’articolo</b><button type="button" className="icon-button" onClick={onClose} aria-label="Chiudi fotocamera"><X size={18}/></button></div>{error ? <p>{error}</p> : <video ref={video} playsInline muted style={{ width: '100%', maxHeight: 240, borderRadius: 8 }}/>}</div>;
}
export default function StabilimentoApp() {
    // Modalità prova: a sample archive in this browser only. While it is open every screen shows it and nothing is sent to the server.
    const [trial, setTrial] = useState<State | null>(null);
    const [liveState, setState] = useState<State>(initialState);
    const state = trial ?? liveState;
    const [liveRecent, setRecentAudit] = useState<Audit[]>([]);
    // Attività recenti: una voce per operazione (senza le righe «(continua …)»).
    const recentAudit = useMemo(() => trial ? trial.audit.filter(a => !isAuditContinuation(a)).slice(-20).reverse() : liveRecent, [trial, liveRecent]);
    const [liveArchive, setArchiveCounts] = useState<Record<string, number>>({});
    const archiveCounts = trial ? NO_ARCHIVE : liveArchive;
    const [stateBytes, setStateBytes] = useState<number | null>(null);
    const [navHidden, setNavHidden] = useState(false);
    const [navAnimated, setNavAnimated] = useState(false);
    const trialRef = useRef<State | null>(null);
    const [simulating, setSimulating] = useState(false);
    const [simShown, setSimShown] = useState(0);
    /** Run open at the last server read: lets the page notice a close made by the line's button. */
    const activeLive = useRef<string | undefined>(undefined);
    /** Run being corrected: may come from the archive (closed more than 30 days ago), not only from the hot state. */
    const [correcting, setCorrecting] = useState<State['sessions'][number] | null>(null);
    const [devicesEnabled, setDevicesEnabled] = useState(false);
    const devicesOn = !trial && devicesEnabled;
    const [devices, setDevices] = useState<DeviceInfo[] | null>(null);
    const [saveStatus, setSaveStatus] = useState<SaveStatus>({ kind: 'idle' });
    const [now, setNow] = useState(() => Date.now());
    const [pendingInfo, setPendingInfo] = useState<Pending | null>(null);
    const [palette, setPalette] = useState(false);
    const [role, setRole] = useState<Role>('amministrazione');
    const accessRole: Role = trial ? 'amministrazione' : role;
    const can = (type: Action['type']) => canRecord(accessRole, type);
    const isAdmin = accessRole === 'amministrazione';
    const [lotFilter, setLotFilter] = useState<'all' | 'expired' | 'soon' | 'blocked' | 'available'>('all');
    /** Stock grouped by product (total, lots on click) or one row per lot. */
    const [stockView, setStockView] = useState<'product' | 'lot'>('product');
    const [areaFilter, setAreaFilter] = useState('');
    const [catalogFocus, setCatalogFocus] = useState<{ code: string; nonce: number; id?: string; campo?: string } | null>(null);
    /** «Manca…» → scheda del cliente con il cursore sul campo (customers-panel, focusRequest). */
    const [customerFocus, setCustomerFocus] = useState<{ customerId?: string; campo: string; nonce: number } | null>(null);
    /** «Manca…» → un campo di una schermata che non ha una richiesta propria (piano di carico, Configurazione). */
    const [fieldFocus, setFieldFocus] = useState<{ view: View; find: () => HTMLElement | null; nonce: number } | null>(null);
    // Le richieste si usano una volta sola (revisione del reparto, UI-2): poi tornano a null, così rientrando in Clienti,
    // Catalogo, Carichi o Configurazione non si riapre da sola la scheda o il menu «Altro».
    const clearCatalogFocus = useCallback(() => setCatalogFocus(null), []);
    const clearCustomerFocus = useCallback(() => setCustomerFocus(null), []);
    const [version, setVersion] = useState(0);
    const [liveLoaded, setLoaded] = useState(false);
    /** Trial data is always «loaded»; the real archive is loaded once the server answered. */
    const loaded = Boolean(trial) || liveLoaded;
    const [view, setView] = useState<View>('overview');
    // Riquadro delle pedane a spento: solo con #pedane alla fine dell'indirizzo (correzione finale revisione 89, M8).
    const [askPallets, setAskPallets] = useState(false);
    /** #cella nell'indirizzo: si conta ogni richiesta, l'effetto dopo la lettura dello stato decide (solo a pedane accese). */
    const [cellaAsk, setCellaAsk] = useState(0);
    /** P11: la rilettura dei 15 s si salta su Magazzino dal vivo (lì lo stato si rilegge solo quando cambia la versione). */
    const viewRef = useRef<View>('overview'); viewRef.current = view;
    const [mobile, setMobile] = useState(false);
    const [search, setSearch] = useState('');
    const [tab, setTab] = useState('catalog');
    const [inventoryOpen, setInventoryOpen] = useState(false);
    const [customerImportOpen, setCustomerImportOpen] = useState(false);
    const [recallOpen, setRecallOpen] = useState(false);
    const [customerCardOpen, setCustomerCardOpen] = useState(false);
    const [customerCardDirty, setCustomerCardDirty] = useState(false);
    const customerCardRef = useRef(false);
    const onCustomerDialog = useCallback((open: boolean, dirty = false) => { customerCardRef.current = open; setCustomerCardOpen(open); setCustomerCardDirty(open && dirty); }, []);
    const [createRequested, setCreateRequested] = useState(false);
    const [receiveProductId, setReceiveProductId] = useState('');
    const [orderFilter, setOrderFilter] = useState('open');
    const [loadsDay, setLoadsDay] = useState(''); const [loadsDirty, setLoadsDirty] = useState(false); const [loadsDraftHeading, setLoadsDraftHeading] = useState<string | null>(null);
    /** Calendario: giorno di riferimento e vista (stato della pagina, mai nell'indirizzo); null = oggi, mese o elenco. */
    const [calendarPick, setCalendarPick] = useState<CalendarPick | null>(null);
    const [modal, setModal] = useState<Modal>(null);
    /** Quantità scritta nella finestra «Quantità bloccata» (collaudo 15/12): «Annulla pronto e blocca» compare solo sopra il limite. */
    const [blockDraft, setBlockDraft] = useState<{ id: string; value: string } | null>(null);
    /** Cartello «RESO – NON USARE» da stampare (giro 4, punto 3). */
    const [signJob, setSignJob] = useState<ReturnSignJob | null>(null);
    const signDone = useCallback(() => setSignJob(null), []);
    const [dispatchBlocked, setDispatchBlocked] = useState(false);
    // Avvio con le fotocellule scelto nella finestra di avvio (per l'avviso del ponte che non risponde).
    const [startDevice, setStartDevice] = useState(true);
    /** Stampa del foglio di preparazione (due copie per ordine) o del cartello ordine: solo lettura. */
    type CarichiPickJob = { kind: 'carichi'; job: CarichiJob; ids: string[]; at: string; ns: Record<string, { n: number; docs: number; code?: string; plan?: string }>; plans: { key: string; code: string }[] };
    const [pickJob, setPickJob] = useState<{ kind: 'sheet' | 'sign'; ids: string[]; at: string; ns: Record<string, { n: number; docs: number; code?: string; plan?: string }> } | CarichiPickJob | null>(null);
    /** Segno «stampato» dei carichi nello stato (giro 4, punto 9): aggiornato a ogni render, chiamato dopo la stampa. */
    const markPrinted = useRef<(job: CarichiPickJob) => void>(() => undefined);
    const [pickPrinted, setPickPrinted] = useState<Record<string, PickPrinted>>({});
    const [prepareDiff, setPrepareDiff] = useState(false);
    /** Bozza della «Conferma del carico» (F3): resta finché la finestra è aperta, anche dopo un conflitto di salvataggio. */
    const [confirmDraft, setConfirmDraft] = useState<ConfirmDraft>(emptyDraft);
    // F5b: pedane di «Lotto partito diverso» e «Correggi le pedane» che non tornano = pulsante spento.
    const [fixBlocked, setFixBlocked] = useState(false);
    /** Lotto scritto da cambiare, quando dal pronto si va subito a «Lotto preso diverso». */
    const [swapFrom, setSwapFrom] = useState('');
    /**
     * Ogni apertura di «Lotto preso diverso» è una finestra nuova (revisione del reparto, UI-1): con il server vero la finestra
     * si chiude e si riapre nello stesso disegno, e con la stessa key i campi restavano scritti (un secondo clic registrava
     * un cambio che nessuno aveva fatto).
     */
    const [swapNonce, setSwapNonce] = useState(0);
    const [tsOpen, setTsOpen] = useState<{ orderIds?: string[]; tab?: 'correggere' } | null>(null);
    const [cancelReason, setCancelReason] = useState('');
    const [busy, setBusy] = useState(false);
    // Correzione giro 1 (osservatore): le domande della conferma del carico stanno dentro l'app, non nella finestra del browser.
    const [question, setQuestion] = useState<{ text: string; yes: string; no: string; resolve: (ok: boolean) => void } | null>(null);
    // Campo obbligatorio mancante: il primo campo dice nel riquadro della finestra cosa manca e torna in vista.
    const invalidShown = useRef(false);
    const onFormInvalid = (e: SyntheticEvent<HTMLFormElement>) => {
        ITALIAN_VALIDITY.onInvalidCapture(e);
        if (invalidShown.current) return; invalidShown.current = true; setTimeout(() => { invalidShown.current = false; }, 0);
        setError(missingFieldText(e.target)); (e.target as HTMLElement).scrollIntoView?.({ block: 'center' });
    };
    const askInApp = (text: string, yes: string, no: string) => new Promise<boolean>(resolve => setQuestion({ text, yes, no, resolve }));
    const answerQuestion = (ok: boolean) => { setQuestion(q => { q?.resolve(ok); return null; }); };
    const [error, setErrorText] = useState('');
    // Ogni errore nuovo (anche uguale al precedente) porta in vista il messaggio della finestra aperta: a telefono il
    // riquadro sta in cima e, senza questo, chi tocca «Conferma» in fondo non lo vede (collaudo F16, 390 px).
    const [errorSeq, setErrorSeq] = useState(0);
    const setError = useCallback((text: string) => { setErrorText(text); if (text) setErrorSeq(x => x + 1); }, []);
    const modalErrorRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!errorSeq) return;
        modalErrorRef.current?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }, [errorSeq]);
    const [toast, setToast] = useState('');
    const [code, setCode] = useState('');
    // Scelte della finestra di avvio legate all'articolo letto: cambiando articolo tornano ai valori normali.
    const [lotChoice, setLotChoice] = useState<string | null>(null);
    const [manualLot, setManualLot] = useState('');
    const [identDraft, setIdentDraft] = useState('');
    const [camera, setCamera] = useState(false);
    const [online, setOnline] = useState(true);
    const dialog = useRef<HTMLElement>(null);
    const [orderRows, setOrderRows] = useState([{ productId: '', quantity: 1 }]);
    // Configuratore delle pedane (Teo, 11/12/2026): null = proposta automatica, niente da salvare.
    const [orderPallets, setOrderPallets] = useState<OrderPallet[] | null>(null);
    const [palletsOrderId, setPalletsOrderId] = useState<string | null>(null);
    const [orderHead, setOrderHead] = useState<OrderHead>(() => emptyOrderHead([]));
    // Pagina aperta prima di una pubblicazione: avviso fisso e niente salvataggi finché non si ricarica.
    const [outdated, setOutdated] = useState(false);
    // Data consigliata dell'ordine, facoltativa (Teo, 02/12/2026): con la data i lotti proposti scadono quel giorno o dopo.
    const [orderDate, setOrderDate] = useState('');
    // Passo 2 (E1): con una parte da produrre la scelta è obbligatoria e senza valore proposto.
    const [orderWaitAll, setOrderWaitAll] = useState<'' | 'subito' | 'tutto' | 'riporta'>('');
    // Riporti (PR F, F16): scelta per ogni riporto in attesa del cliente; assente = «Aggiungi».
    const [carryChoices, setCarryChoices] = useState<CarryChoices>({});
    // The uncertain request survives tab and browser restarts (localStorage); the server receipt decides.
    const retry = useRef<Pending | null>(null);
    const pending = pendingInfo !== null;
    const sending = useRef(false);
    // Id di un'operazione che la ricevuta dà già per salvata ma la cui rilettura non era riuscita.
    const committedPending = useRef<string | null>(null);
    function setRetry(value: Pending | null) { const previous = retry.current; retry.current = value; setPendingInfo(value?.status === 'sending' ? null : value); if (value) writePending(value); else if (previous) removePending(previous.id); }
    function clearPending() { committedPending.current = null; setRetry(null); }
    const today = todayRome(new Date(now));
    const index = useMemo(() => stockIndex(state, today), [state, today]);
    // «Ordini e disponibilità» della pagina Produzione: solo lettura, dagli stessi dati (anche in prova).
    const demand = useMemo(() => orderDemand(state, today), [state, today]);
    const productsById = useMemo(() => new Map(state.products.map(p => [p.id, p])), [state.products]);
    const lotsById = useMemo(() => new Map(state.lots.map(l => [l.id, l])), [state.lots]);
    const current = activeSession(state);
    // Conteggio dal vivo del ponte: solo in Produzione, con una lavorazione da fotocellule, mai in modalità prova.
    const liveCount = useLiveCount(Boolean(!trial && ((view === 'production' && current?.source === 'device') || (view === 'settings' && devicesOn) || (modal?.type === 'start' && devicesOn))));
    // Finestra di avvio aperta con i dispositivi: ora dell'apertura e orologio a 5 s, così l'avviso del ponte muto non
    // lampeggia con dati vecchi e non arriva fino a 60 s tardi se le letture si fermano.
    const startWatch = !trial && modal?.type === 'start' && devicesOn;
    const [startOpenedAt, setStartOpenedAt] = useState<number | null>(null);
    const [startClock, setStartClock] = useState(0);
    useEffect(() => {
        if (!startWatch) { setStartOpenedAt(null); return; }
        const t0 = Date.now(); setStartOpenedAt(t0); setStartClock(t0);
        const tick = setInterval(() => setStartClock(Date.now()), 5_000);
        // Pagina nascosta: l'avviso si sospende; tornata visibile si riparte come a una nuova apertura (una lettura fresca,
        // o al più 10 s), così dati vecchi di prima non fanno lampeggiare l'avviso.
        const visible = () => { if (document.visibilityState === 'visible') { const t = Date.now(); setStartOpenedAt(t); setStartClock(t); } else setStartOpenedAt(null); };
        document.addEventListener('visibilitychange', visible);
        return () => { clearInterval(tick); document.removeEventListener('visibilitychange', visible); };
    }, [startWatch]);
    const openOrders = state.orders.filter(o => !['dispatched', 'cancelled'].includes(o.status));
    const near = expiringLots(state, today, 7);
    const lows = state.products.filter(p => p.minStock > 0 && index.totals(p.id).available < p.minStock);
    const producedToday = state.sessions.filter(s => s.day === today);
    const product = (id: string) => productsById.get(id);
    // Ultima risposta mostrata. Prima di ogni richiesta che riporta lo stato si annota (seen): all'arrivo la risposta si scarta
    // solo se nel frattempo se n'è applicata un'altra più nuova (per esempio una lettura partita prima di uno spegnimento della
    // stampa automatica e arrivata dopo). Un archivio davvero riportato indietro sul server si mostra (lib/response-order.ts).
    const applied = useRef<{ version: number; state: State } | null>(null);
    /** Applies a server answer unless a newer one was applied while it travelled; returns whether it was applied. */
    function applyResponse(data: WorkspaceResponse, seen: typeof applied.current): boolean {
        // Server con un'altra versione del programma: questa pagina è vecchia, si ricarica (non si salva più).
        if (pageOutdated(data.appVersion)) setOutdated(true);
        if (staleResponse(applied.current, seen, data.version)) return false;
        applied.current = { version: data.version, state: data.state };
        // The line's button closed the run (bridge): say so, with what entered stock.
        const was = activeLive.current;
        const closedByLine = was ? data.state.sessions.find(x => x.id === was && x.status === 'closed' && x.closedBy === 'device') : undefined;
        if (closedByLine) setToast(`Lavorazione ${closedByLine.productCode} chiusa dal contapezzi: ${n(closedByLine.cartons)} cartoni${closedByLine.stockLoaded ? `, ${n(closedByLine.loadedQuantity ?? 0)} ${closedByLine.unit ?? ''} caricati in magazzino` : ''}.`);
        activeLive.current = activeSession(data.state)?.id;
        setState(data.state);
        setVersion(data.version);
        if (data.recentAudit) setRecentAudit(data.recentAudit);
        if (data.archive) setArchiveCounts(data.archive);
        if (typeof data.stateBytes === 'number') setStateBytes(data.stateBytes);
        if (typeof data.devicesEnabled === 'boolean') setDevicesEnabled(data.devicesEnabled);
        if (data.role === 'amministrazione' || data.role === 'laboratorio') setRole(data.role);
        return true;
    }
    /**
     * Rilegge lo stato dal server. true se la pagina mostra ora quello stato o uno più nuovo (una risposta scartata vuol dire
     * che nel frattempo se n'è applicata una con versione più alta); false se la lettura non è riuscita.
     */
    const reload = useCallback(async function reload(options?: { light?: boolean }): Promise<boolean> { try {
        const seen = applied.current;
        const confirmedId = committedPending.current;
        // Rilettura dei 15 s: leggera, senza i conteggi dell'archivio (restano gli ultimi letti; collaudo giro 1).
        const res = await request(options?.light === true ? '/api/workspace?leggero=1' : '/api/workspace');
        const data = await readWorkspaceResponse<WorkspaceResponse>(res); if (pageOutdated(data.appVersion)) setOutdated(true);
        if (!res.ok)
            throw new Error(data.error || 'Impossibile leggere i dati.');
        applyResponse(data, seen);
        setLoaded(true);
        setNow(Date.now());
        setError('');
        // Operazione già confermata dalla ricevuta, rimasta in sospeso solo perché la rilettura non era riuscita: ora la
        // pagina mostra lo stato salvato, quindi il riquadro arancione si toglie (e le altre operazioni tornano libere).
        // Non mentre parte «Ripeti la stessa operazione»: se quel POST poi fallisce, il riquadro deve restare.
        if (confirmedId && retry.current?.id === confirmedId && !sending.current) { committedPending.current = null; setRetry(null); setSaveStatus({ kind: 'saved', at: Date.now() }); setToast('L’operazione in sospeso risulta già salvata: non va ripetuta.'); }
        return true;
    }
    catch (e) {
        setError(describeError(e, 'Connessione non disponibile. I dati mostrati possono non essere aggiornati.'));
        return false;
    } }, []);
    /**
     * Read-only check of an uncertain request: committed → done once the page shows the saved state; otherwise the user
     * decides. Salvata ma rilettura fallita: l'operazione resta «da verificare» con il riquadro arancione e il messaggio,
     * così la casella della stampa automatica non resta spenta senza spiegazione.
     */
    async function checkPending(entry: Pending) { try {
        const res = await request('/api/workspace/receipt?id=' + encodeURIComponent(entry.id));
        const data = await res.json() as { committed?: boolean; error?: string };
        // Durante la verifica l'operazione in sospeso è cambiata o si è chiusa («Ripeti», spegnimento, rilettura): non si tocca.
        if (retry.current?.id !== entry.id) return;
        if (!res.ok) throw new Error(data.error || 'Verifica non riuscita.');
        if (data.committed) {
            const shown = await reload();
            // Durante la rilettura l'operazione in sospeso è cambiata o si è chiusa (un'altra verifica, la rilettura stessa):
            // non si tocca più.
            if (retry.current?.id !== entry.id) return;
            // Come in reload(): non mentre parte «Ripeti la stessa operazione». Se quel POST fallisce il riquadro resta, e si
            // chiude alla prima rilettura riuscita dopo (la ricevuta ha già detto che è salvata).
            if (sending.current) { committedPending.current = entry.id; return; }
            if (shown) { clearPending(); setSaveStatus({ kind: 'saved', at: Date.now() }); setToast('L’operazione in sospeso risulta già salvata: non va ripetuta.'); }
            else { committedPending.current = entry.id; setRetry({ ...entry, status: 'uncertain' }); setSaveStatus({ kind: 'uncertain' }); setError(entry.key === LABEL_PRINT_ON_KEY ? 'Accensione salvata sul server, ma la pagina non si è aggiornata: premi «Ricarica dati».' : 'Operazione salvata sul server, ma la pagina non si è aggiornata: premi «Ricarica dati».'); }
        }
        // Mentre parte «Ripeti la stessa operazione» decide il suo esito (se fallisce mostra il suo errore).
        else if (!sending.current) setSaveStatus({ kind: 'uncertain' });
    } catch (e) { if (retry.current?.id !== entry.id || sending.current) return; setSaveStatus({ kind: 'uncertain' }); setError(describeError(e, 'Verifica dell’operazione sospesa non riuscita.')); } }
    useEffect(() => {
        // Requests another live tab is still sending are shown only after the grace period.
        const recover = () => { if (sending.current || retry.current) return; const saved = listPending({ foreignOnly: true })[0]; if (saved) { retry.current = saved; setPendingInfo(saved); setSaveStatus({ kind: 'uncertain' }); void checkPending(saved); } };
        recover(); const later = setTimeout(recover, SENDING_GRACE_MS + 1_000);
        // Cella leggera (17/12/2026): #cella porta a /cella solo a pedane accese, dopo la lettura dello stato (effetto sotto).
        // A spento l'indirizzo resta e la pagina è quella di sempre, come f585c06 (ricontrollo 89b, s3).
        reload(); const listener = () => { const id = location.hash.slice(1); if (id === 'cella') { setCellaAsk(n => n + 1); return; } if (id === PALLET_SWITCH_HASH) { setAskPallets(true); setView('settings'); return; } if (id in viewNames)
        setView(id as View); }; listener(); window.addEventListener('hashchange', listener); const connection = () => setOnline(navigator.onLine); connection(); window.addEventListener('online', connection); window.addEventListener('offline', connection); return () => { clearTimeout(later); window.removeEventListener('hashchange', listener); window.removeEventListener('online', connection); window.removeEventListener('offline', connection); }; }, []);
    // #cella → /cella solo a stato letto e pedane accese (ricontrollo 89b, s3); a spento niente, come f585c06.
    useEffect(() => { if (loaded && palletsOn(state) && location.hash === '#cella') location.replace('/cella'); }, [loaded, palletsOn(state), cellaAsk]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { if (!modal)
        return; const before = document.activeElement as HTMLElement | null; const el = dialog.current; const focusable = () => Array.from(el?.querySelectorAll<HTMLElement>('button:not([disabled]),input:not([disabled]),select,textarea,a[href]') || []); (el?.querySelector<HTMLElement>('[data-autofocus]') ?? focusable().find(x => x.tagName === 'INPUT') ?? focusable()[0])?.focus(); const key = (e: KeyboardEvent) => { if (e.key !== 'Tab')
        return; const list = focusable(); if (!list.length)
        return; const first = list[0], last = list[list.length - 1]; if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
    }
    else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
    } }; document.addEventListener('keydown', key); return () => { document.removeEventListener('keydown', key); before?.focus(); }; }, [modal]);
    // Returning to an open tab or regaining the network refreshes data (form fields are kept: they are not part of the state).
    useEffect(() => {
        // In prova nessuna chiamata al server (AGENTS.md; collaudo giro 1): rilettura sospesa finché la prova è aperta.
        const visible = () => { if (document.visibilityState === 'visible') { setNow(Date.now()); if (!trialRef.current) void reload(); } };
        const back = () => { if (!trialRef.current) void reload(); };
        document.addEventListener('visibilitychange', visible); window.addEventListener('online', back);
        const tick = setInterval(() => setNow(Date.now()), 60_000);
        // While the page is open the archive is re-read every 15 s: runs closed by the line's button and their
        // stock load appear without clicking anything. Skipped while a form is open or a save is running.
        const live = setInterval(() => { if (document.visibilityState === 'visible' && !trialRef.current && !sending.current && !document.querySelector('.modal') && viewRef.current !== 'magazzino-vivo') void reload({ light: true }); }, 15_000);
        // Another tab started or resolved an uncertain request: share the same banner.
        const storage = (e: StorageEvent) => { if (e.key !== PENDING_STORAGE_KEY || sending.current) return; const value = listPending({ foreignOnly: true })[0] ?? null; retry.current = value; setPendingInfo(value); };
        window.addEventListener('storage', storage);
        return () => { document.removeEventListener('visibilitychange', visible); window.removeEventListener('online', back); window.removeEventListener('storage', storage); clearInterval(tick); clearInterval(live); };
    }, [reload]);
    // I conteggi dell'archivio si rileggono quando servono davvero: aprendo lo Storico (una lettura per apertura, nessuna
    // periodica; collaudo giro 1). Per il resto valgono quelli della prima lettura, del ritorno alla pagina e di «Aggiorna».
    const wantsCounts = !trial && view === 'history';
    // Solo quando si entra in quelle viste: all'apertura della pagina i conteggi arrivano già con la prima lettura.
    const countsWanted = useRef<boolean | null>(null);
    useEffect(() => { const before = countsWanted.current; countsWanted.current = wantsCounts; if (before === false && wantsCounts) void reload(); }, [wantsCounts, reload]);
    const loadDevices = useCallback(async () => { try { const res = await request('/api/devices'); const data = await res.json() as { devices?: DeviceInfo[] }; if (res.ok && data.devices) setDevices(data.devices); } catch { /* status stays unknown */ } }, []);
    // In prova nessuna chiamata al server (AGENTS.md): l'elenco dei dispositivi non si legge.
    const inTrial = trial !== null;
    useEffect(() => {
        if (inTrial || (view !== 'production' && view !== 'settings')) return;
        const first = setTimeout(() => { void loadDevices(); }, 0);
        const timer = setInterval(() => { if (document.visibilityState === 'visible') void loadDevices(); }, 30_000);
        return () => { clearTimeout(first); clearInterval(timer); };
    }, [view, inTrial, loadDevices]);
    useEffect(() => { if (toast) {
        const t = setTimeout(() => setToast(''), 4500);
        return () => clearTimeout(t);
    } }, [toast]);
    // Foglio di preparazione / cartello: si disegna il blocco di stampa, poi si apre la stampa del browser; dopo la stampa si toglie.
    useEffect(() => {
        if (!pickJob) return;
        const body = document.body; body.classList.add('printing-pick');
        // Giro 4 (punto 9): dopo la stampa dei carichi il segno «stampato» va nello stato, così tutti i browser lo vedono.
        const finish = () => { body.classList.remove('printing-pick'); window.removeEventListener('afterprint', finish); setPickJob(null); if (pickJob.kind === 'carichi') markPrinted.current(pickJob); };
        window.addEventListener('afterprint', finish);
        const frame = requestAnimationFrame(() => {
            if (pickJob.kind === 'carichi') rememberPlans(pickJob.plans.map(p => ({ ...p, at: pickJob.at })));
            if (pickJob.kind === 'sheet' || pickJob.kind === 'carichi') setPickPrinted(prev => {
                const next = { ...prev, ...Object.fromEntries(pickJob.ids.map(id => [id, { at: pickJob.at, n: pickJob.ns[id]?.n ?? 1, docs: pickJob.ns[id]?.docs ?? 0, ...(pickJob.ns[id]?.code ? { code: pickJob.ns[id].code } : {}), ...(pickJob.ns[id]?.plan ? { plan: pickJob.ns[id].plan } : {}) }])) };
                // Promemoria limitato agli ultimi 200 ordini.
                const trimmed = Object.fromEntries(Object.entries(next).sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, 200));
                try { localStorage.setItem(PICK_PRINTED_KEY, JSON.stringify(trimmed)); } catch { /* solo promemoria */ }
                return trimmed;
            });
            window.print();
        });
        return () => { cancelAnimationFrame(frame); window.removeEventListener('afterprint', finish); body.classList.remove('printing-pick'); };
    }, [pickJob]);
    // Browser preferences, read after the first render (the server has no localStorage).
    useEffect(() => {
        try {
            const hidden = localStorage.getItem(NAV_KEY) === '1';
            // Una prova salvata prima del 28/11/2026 poteva contenere il catalogo vero delle etichette: si cancella.
            const stored = localStorage.getItem(TRIAL_STORAGE_KEY);
            if (stored && /"labels":\[\{|"label":\{/.test(stored)) localStorage.removeItem(TRIAL_STORAGE_KEY);
            const saved = localStorage.getItem(TRIAL_ACTIVE_KEY) === '1' ? readTrialState(localStorage.getItem(TRIAL_STORAGE_KEY)) : null;
            let printedMap: Record<string, PickPrinted> = {};
            // Promemoria di prima: la sola ora vale per l'uscita 1.
            const printedValue = (v: unknown): PickPrinted | undefined => typeof v === 'string' ? { at: v, n: 1 } : v && typeof v === 'object' && typeof (v as PickPrinted).at === 'string' && Number.isSafeInteger((v as PickPrinted).n) && (v as PickPrinted).n > 0 ? { at: (v as PickPrinted).at, n: (v as PickPrinted).n, ...(Number.isSafeInteger((v as PickPrinted).docs) && (v as PickPrinted).docs! >= 0 ? { docs: (v as PickPrinted).docs } : {}), ...(typeof (v as PickPrinted).code === 'string' && /^[0-9A-Z]{4}$/.test((v as PickPrinted).code!) ? { code: (v as PickPrinted).code } : {}), ...(typeof (v as PickPrinted).plan === 'string' ? { plan: (v as PickPrinted).plan } : {}) } : undefined;
            try { const raw = JSON.parse(localStorage.getItem(PICK_PRINTED_KEY) || '{}'); if (raw && typeof raw === 'object') printedMap = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, printedValue(v)]).filter((e): e is [string, PickPrinted] => Boolean(e[1]))); } catch { /* promemoria illeggibile: si riparte vuoti */ }
            queueMicrotask(() => { setNavHidden(hidden); if (saved) setTrial(saved); setPickPrinted(printedMap); });
        } catch { /* storage unavailable: defaults */ }
    }, []);
    useEffect(() => {
        trialRef.current = trial;
        document.documentElement.dataset.prova = trial ? '1' : '';
        try { if (trial) { localStorage.setItem(TRIAL_STORAGE_KEY, JSON.stringify(trial)); localStorage.setItem(TRIAL_ACTIVE_KEY, '1'); } }
        catch { /* trial kept in memory only */ }
    }, [trial]);
    // Simulated counter (trial only): +1 carton per second, recorded in batches of 10.
    const simSessionId = trial && simulating ? activeSession(trial)?.id : undefined;
    useEffect(() => {
        if (!simSessionId) return;
        let pending = 0;
        const timer = setInterval(() => {
            pending += 1;
            if (pending >= SIM_BATCH) { const cartons = pending; pending = 0; setTrial(prev => countIn(prev, simSessionId, cartons)); }
            setSimShown(pending);
        }, SIM_TICK_MS);
        // Stopping (or closing the run) records the cartons counted since the last reading.
        return () => { clearInterval(timer); const cartons = pending; if (cartons) setTrial(prev => countIn(prev, simSessionId, cartons)); setSimShown(0); };
    }, [simSessionId]);
    // Leaving the page with an open form or a save in progress asks for confirmation.
    useEffect(() => {
        if (!modal && !busy && !customerCardDirty && !loadsDirty) return;
        const guard = (e: BeforeUnloadEvent) => { e.preventDefault(); };
        window.addEventListener('beforeunload', guard);
        return () => window.removeEventListener('beforeunload', guard);
    }, [modal, busy, customerCardDirty, loadsDirty]);
    // Ctrl/⌘ K anywhere, or «/» outside text fields, opens the global search.
    useEffect(() => {
        const key = (e: KeyboardEvent) => {
            const typing = (e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"]');
            // Con la scheda di un cliente aperta la ricerca non si apre: non deve chiuderla né cambiare pagina sotto di lei.
            if (customerCardRef.current) { if (((e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey)) e.preventDefault(); return; }
            if ((e.key === 'k' || e.key === 'K') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); setPalette(true); }
            else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); setPalette(true); }
        };
        document.addEventListener('keydown', key);
        return () => document.removeEventListener('keydown', key);
    }, []);
    useEffect(() => { const closeMenu = (e: KeyboardEvent) => { if (e.key === 'Escape') setMobile(false); }; if (mobile) document.addEventListener('keydown', closeMenu); return () => document.removeEventListener('keydown', closeMenu); }, [mobile]);
    function go(v: View) { setView(v); window.history.pushState(null, '', '#' + v); setSearch(''); setMobile(false); if (v !== 'overview') setNow(nowMs()); }
    function open(type: string, id?: string, mode?: 'correzione') { if (type === 'close' && simulating) stopSim(); if (type === 'product') { setModal(null); go('inventory'); setTab('catalog'); setCreateRequested(true); setError(''); return; } setReceiveProductId(type === 'receive' ? id || '' : ''); setError(''); setCode(''); setLotChoice(null); setManualLot(''); setIdentDraft(''); setStartDevice(true); setCamera(false); setOrderRows([{ productId: '', quantity: 1 }]); setOrderPallets(null); setOrderHead(emptyOrderHead(state.customers ?? [])); setOrderDate(''); setOrderWaitAll(''); setCarryChoices({}); setPrepareDiff(false); setConfirmDraft(emptyDraft()); setSwapFrom(''); setCancelReason(''); setDispatchBlocked(false); setBlockDraft(null); setModal({ type, id, ...(mode ? { mode } : {}) }); }
    /** keepOpen: la finestra resta aperta (cliente aggiunto dalla finestra «Nuovo ordine»). */
    async function act(action: Action, message = 'Operazione salvata', { keepOpen = false }: { keepOpen?: boolean } = {}) {
        if (busy)
            return false;
        if (trial) {
            // Un file di clienti veri non deve mai finire nei dati di prova (né nelle loro esportazioni).
            if (action.type === 'customer.import') { setError('In modalità prova l’import dei clienti non è disponibile: esci dalla prova per importare i clienti veri.'); return false; }
            // Same rules as the server, applied in this browser only.
            // Latest trial state (a simulator reading may not be rendered yet), computed here so errors can be shown.
            try { const next = applyAction(trialRef.current ?? trial, action, { actor: TRIAL_ACTOR, sheetRequired: true }); trialRef.current = next; setTrial(next); if (!keepOpen) setModal(null); setError(''); setToast(message + ' · solo in prova, nulla salvato'); return true; }
            catch (e) { setError(e instanceof Error ? e.message : 'Operazione non valida.'); return false; }
        }
        if (outdated) { setError(PAGE_OUTDATED_TEXT); return false; }
        const key = JSON.stringify(action);
        // Con una finestra aperta il riquadro arancione è nascosto: si chiude la finestra; senza finestra il riquadro è in alto.
        if (retry.current && retry.current.key !== key) { setError(modal || inventoryOpen || customerImportOpen || customerCardOpen ? 'Prima verifica l’operazione in attesa di conferma. Chiudi questa finestra e usa il pulsante di recupero.' : 'Prima verifica l’operazione in sospeso con i pulsanti del riquadro arancione in alto.'); return false; }
        setBusy(true);
        setError('');
        setSaveStatus({ kind: 'saving' });
        // The id is created once and reused for every retry of the same operation.
        // Stored as «sending» before the request: if the tab closes now, the next load verifies it.
        const entry: Pending = { ...(retry.current ?? { key, id: crypto.randomUUID(), version, label: message }), at: new Date().toISOString(), status: 'sending' };
        sending.current = true;
        setRetry(entry);
        let uncertain = true;
        try {
            const seen = applied.current;
            const res = await request('/api/workspace', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, expectedVersion: entry.version, requestId: entry.id, appVersion: APP_VERSION }) }, 20_000);
            // A non-JSON or incomplete answer (e.g. login page after an expired session) is uncertain, never «saved».
            const data = await readWorkspaceResponse<WorkspaceResponse>(res); if (pageOutdated(data.appVersion)) setOutdated(true);
            if (!res.ok) {
                // A JSON 4xx: the server certainly did not apply this request. 5xx: outcome unknown, keep it pending.
                if (res.status >= 400 && res.status < 500) { uncertain = false; clearPending(); }
                if (res.status === 409 && data.state) { applyResponse(data, seen); setLoaded(true); }
                throw new Error(data.error || 'Salvataggio non riuscito.');
            }
            applyResponse(data, seen);
            clearPending();
            setSaveStatus({ kind: 'saved', at: nowMs() });
            if (!keepOpen) setModal(null);
            setToast(data.duplicate ? 'Operazione già registrata: nessun doppione.' : message);
            return true;
        }
        catch (e) {
            if (uncertain && retry.current) setRetry({ ...retry.current, status: 'uncertain' });
            setSaveStatus({ kind: uncertain ? 'uncertain' : 'failed' });
            setError(uncertain ? describeError(e, 'Salvataggio non confermato.') + ' Usa «Verifica» o ripeti la stessa operazione: non sarà duplicata.' : describeError(e, 'Salvataggio non riuscito.'));
            return false;
        }
        finally {
            sending.current = false;
            setBusy(false);
        }
    }
    /**
     * Stampa automatica delle etichette: accenderla passa da act(); spegnerla no. Lo spegnimento non aspetta altre operazioni
     * in sospeso, riprova da solo se la versione è cambiata (409) e, con un esito incerto, rilegge lo stato e lo dice
     * (revisione del PC reparto). settings.update con il solo labelPrint 'spenta' si può ripetere senza effetti doppi.
     */
    async function setLabelPrint(on: boolean): Promise<boolean> {
        const action: Action = { type: 'settings.update', settings: { labelPrint: on ? 'automatica' : 'spenta' } };
        if (trial) return act(action, on ? 'Stampa automatica delle etichette accesa' : 'Stampa automatica delle etichette spenta');
        if (on) {
            const done = await act(action, 'Stampa automatica delle etichette accesa');
            // Accensione senza risposta: si controlla subito la ricevuta sul server, così la casella dice il vero
            // (spuntata se è stata salvata, altrimenti «da verificare» accanto alla casella).
            const left = retry.current;
            if (!done && left && left.key === JSON.stringify(action) && left.status === 'uncertain') void checkPending(left);
            return done;
        }
        // Un'accensione in sospeso è superata dallo spegnimento confermato (salvato, già spenta o riletta spenta): si chiude,
        // così una nuova accensione usa un identificativo nuovo (con quello vecchio il server risponderebbe «già registrata»
        // e la stampa resterebbe spenta). Non mentre un altro invio è in corso, e solo se la versione del server ha già superato
        // quella dell'accensione: allora il server la rifiuterebbe anche se arrivasse in ritardo. Altrimenti (per esempio
        // un'accensione presa da un'altra finestra) il riquadro resta, con «Verifica sul server» e «Scarta».
        const closeSupersededOn = (serverVersion: number) => { const p = retry.current; if (p?.key === LABEL_PRINT_ON_KEY && !sending.current && p.version < serverVersion) { clearPending(); setSaveStatus({ kind: 'saved', at: nowMs() }); } };
        // Lo stato più recente mostrato decide (una risposta vecchia scartata non vale come «spenta»).
        const latest = (data: WorkspaceResponse, seen: typeof applied.current) => { applyResponse(data, seen); return applied.current ?? { version: data.version, state: data.state }; };
        let expected = version;
        setError('');
        for (let attempt = 0; attempt < 3; attempt++) {
            let seen = applied.current;
            try {
                const res = await request('/api/workspace', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, expectedVersion: expected, requestId: crypto.randomUUID() }) }, 20_000);
                const data = await readWorkspaceResponse<WorkspaceResponse>(res); if (pageOutdated(data.appVersion)) setOutdated(true);
                if (res.ok) { const now = latest(data, seen); if (now.state.settings?.labelPrint !== 'automatica') { closeSupersededOn(now.version); setToast('Stampa automatica delle etichette spenta'); return true; } expected = now.version; continue; }
                if (res.status === 409 && data.state) { const now = latest(data, seen); expected = now.version; if (now.state.settings?.labelPrint !== 'automatica') { closeSupersededOn(now.version); setToast('Stampa automatica delle etichette già spenta'); return true; } continue; }
                if (res.status >= 400 && res.status < 500) { setError(data.error || 'Spegnimento della stampa automatica non riuscito.'); return false; }
                throw new Error(data.error || 'Risposta non valida.');
            } catch {
                // Esito incerto: si rilegge lo stato vero dal server prima di dire qualcosa.
                try {
                    seen = applied.current;
                    const res = await request('/api/workspace');
                    const data = await readWorkspaceResponse<WorkspaceResponse>(res); if (pageOutdated(data.appVersion)) setOutdated(true);
                    if (res.ok) { const now = latest(data, seen); expected = now.version; if (now.state.settings?.labelPrint !== 'automatica') { closeSupersededOn(now.version); setToast('Stampa automatica delle etichette spenta'); return true; } continue; }
                } catch { /* sotto */ }
                setError('Spegnimento della stampa automatica non confermato: stato da verificare. Riprova o controlla la Configurazione dopo aver ricaricato la pagina.');
                return false;
            }
        }
        setError('Spegnimento della stampa automatica non confermato: stato da verificare. Riprova tra poco.');
        return false;
    }
    /** «Scarta»: the server burns the id, so a late arrival of the original request is refused. */
    async function abandonPending(entry: Pending) {
        if (!confirm('Scartare l’operazione in sospeso? Verrà annullata sul server anche se arrivasse in ritardo. Potrai inserirla di nuovo.')) return;
        try {
            const res = await request('/api/workspace/receipt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: entry.id }) });
            const data = await res.json() as { committed?: boolean; error?: string };
            if (!res.ok) throw new Error(data.error || 'Operazione non riuscita.');
            if (data.committed) {
                // Già salvata: prima si rilegge, così la pagina mostra lo stato salvato (per esempio la casella accesa).
                const shown = await reload();
                if (retry.current?.id !== entry.id) return;
                if (sending.current) { committedPending.current = entry.id; return; }
                if (shown) { clearPending(); setSaveStatus({ kind: 'saved', at: nowMs() }); setToast('L’operazione risultava già salvata: non è stata scartata.'); }
                else { committedPending.current = entry.id; setRetry({ ...entry, status: 'uncertain' }); setSaveStatus({ kind: 'uncertain' }); setError(entry.key === LABEL_PRINT_ON_KEY ? 'Accensione già salvata sul server (non scartata), ma la pagina non si è aggiornata: premi «Ricarica dati».' : 'Operazione già salvata sul server (non scartata), ma la pagina non si è aggiornata: premi «Ricarica dati».'); }
                return;
            }
            retry.current = entry; clearPending();
            setSaveStatus({ kind: 'idle' }); setToast('Operazione scartata: non è stata registrata.');
            await reload();
        } catch (e) { setError(describeError(e, 'Impossibile scartare l’operazione: riprova quando la connessione è disponibile.')); }
    }
    const disabled = busy || (!trial && (!loaded || !online || outdated));
    /** Stops the simulated counter and records the cartons not yet recorded. */
    function stopSim() { setSimulating(false); }
    function startTrial() {
        let sample: State;
        try { sample = readTrialState(localStorage.getItem(TRIAL_STORAGE_KEY)); } catch { sample = buildTrialState(); }
        setTrial(sample); setModal(null); setCustomerImportOpen(false); setInventoryOpen(false); setError(''); setMobile(false); go('production');
        setToast('Modalità prova attiva: dati di esempio, nulla viene salvato nell’archivio.');
    }
    function resetTrial() { if (!confirm('Ricominciare la prova? Le operazioni fatte in prova verranno cancellate da questo browser.')) return; stopSim(); setTrial(buildTrialState()); setToast('Prova ricominciata con dati di esempio nuovi.'); }
    function exitTrial() { stopSim(); setTrial(null); setModal(null); setCustomerImportOpen(false); setInventoryOpen(false); setError(''); try { localStorage.removeItem(TRIAL_ACTIVE_KEY); } catch { /* ignore */ } trialRef.current = null; void reload(); setToast('Sei tornato all’archivio vero.'); }
    function correct(session: State['sessions'][number]) { setCorrecting(session); open('correct', session.id); }
    function toggleNav() { const hidden = !navHidden; setNavAnimated(true); setNavHidden(hidden); try { localStorage.setItem(NAV_KEY, hidden ? '1' : '0'); } catch { /* not remembered */ } }
    const primary = (text: string, type: string, Icon = Plus) => <button className="button primary" disabled={disabled} onClick={() => open(type)}><Icon size={17}/>{text}</button>;
    function exportCSV(lots = state.lots, scope = 'tutti') { const rows = [['Codice', 'Articolo', 'Lotto', 'Scadenza', 'Area', 'Presenti', 'Bloccati', 'Prenotati', 'Disponibili', 'Unità'], ...lots.map(l => [product(l.productId)?.code, product(l.productId)?.name, l.code, l.expiry, l.area, l.quantity, l.blocked, index.lot(l.id).reserved, index.lot(l.id).available, product(l.productId)?.unit])]; DownloadFile(`prima-colazione-giacenze-${scope}-${today}.csv`, '\uFEFF' + rows.map(r => r.map(v => '"' + String(v ?? '').replaceAll('"', '""').replace(/^[=+\-@\t\r]/, "'$&") + '"').join(';')).join('\r\n'), 'text/csv;charset=utf-8'); }
    async function submit(e: FormEvent<HTMLFormElement>) {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const str = (k: string) => String(fd.get(k) || '').trim();
        const num = (k: string) => Number(fd.get(k));
        if (!modal)
            return;
        const id = modal.id || '';
        if ((FIX_KINDS as readonly string[]).includes(modal.type)) {
            const built = fixAction(modal.type as FixKind, fd, id, state);
            if ('error' in built) { setError(built.error); return; }
            const ok = await act(built.action, built.message);
            // Più righe spuntate «ha preso un altro lotto»: registrato un cambio, si apre quello della riga dopo (collaudo 14/12).
            // Riga cambiata solo in parte senza «il resto è del lotto scritto»: si riapre la stessa, per il resto (collaudo 3).
            if (ok && built.action.type === 'order.swapLot') { const a = built.action; const marked = altPending(state.orders.find(o => o.id === id)); const same = marked.find(l => l.lotId === a.fromLotId && l.quantity > a.quantity && a.restSame !== true); const next = same ?? marked.find(l => l.lotId !== a.fromLotId); if (next) openSwap(id, next.lotId); }
            return;
        }
        let action: Action;
        switch (modal.type) {
            case 'receive':
                action = { type: 'lot.receive', lot: { productId: str('productId'), code: str('lotCode'), expiry: str('expiry'), area: str('area'), quantity: num('quantity') } };
                break;
            case 'order':
                { const problem = orderHeadProblem(state.customers ?? [], orderHead); if (problem) { setError(problem); return; } }
                { const problem = carryProblem(orderCarryWaiting, carryChoices, product); if (problem) { setError(problem); return; } }
                if (orderMissing(orderAllRows, orderDate) && (!orderWaitAll || (orderWaitAll === 'riporta' && !orderCarryAllowed))) { setError(orderCarryAllowed ? 'Una parte dell’ordine è da produrre: scegli «Parte subito quello che c’è», «Aspetta tutto» oppure «Parte subito e riporta il resto».' : 'Una parte dell’ordine è da produrre: scegli «Parte subito quello che c’è» oppure «Aspetta tutto».'); return; }
                if (orderCarryRest && orderMissing(orderAllRows, orderDate) && carryRestEmpty(state, orderAllRows, today, orderDate)) { setError('Non c’è niente in cella: l’ordine resterebbe vuoto. Scegli «Aspetta tutto».'); return; }
                { const block = orderPalletsBlock(state, newOrderNeed(state, orderNeedRows, today, orderDate), orderPallets); if (block) { setError(block); return; } }
                action = { type: 'order.create', order: { ...orderHeadInput(orderHead), ...(orderDate ? { date: orderDate } : {}), ...(orderMissing(orderAllRows, orderDate) ? (orderCarryRest ? { carryRest: true } : { waitAll: orderWaitAll === 'tutto' }) : {}), lines: orderRows, ...(orderPallets ? { pallets: orderPallets } : {}), ...(orderCarryWaiting.length ? { carry: carryInput(orderCarryWaiting, carryChoices) } : {}) } };
                { const added = carryInput(orderCarryWaiting, carryChoices).take.length;
                await act(action, `${orderHead.delivery === 'ritira' ? 'Ordine prenotato · ritira il cliente' : 'Ordine prenotato · la consegniamo noi'} · ${orderHeadName(state.customers ?? [], orderHead)}${added ? ` · ${added === 1 ? '1 riporto aggiunto' : `${added} riporti aggiunti`}` : ''}${orderCarryRest && orderMissing(orderAllRows, orderDate) ? ' · il resto è messo da parte per il prossimo ordine' : ''}`); }
                return;
            case 'start': {
                // Lotto scritto a mano: data di produzione AAMMGG vera; se non è oggi, chiedere conferma prima di avviare.
                // Lotto già usato oggi o lotto continuato: niente lotto o scadenza scritti a mano.
                const fixedLot = Boolean(todaysLot) || continuing;
                const lot = fixedLot ? '' : str('lotCode');
                setError('');
                if (lot) {
                    const lotDay = productionLotDay(lot);
                    if (!lotDay) { setError(`${PRODUCTION_LOT_FORMAT}.`); return; }
                    // Giorno di Roma calcolato adesso, non quello aggiornato ogni minuto: giusto anche subito dopo mezzanotte.
                    const startDay = todayRome(new Date());
                    if (lotDay !== startDay && !confirm(`Il lotto ${lot} è la data ${lotDay.split('-').reverse().join('/')}, non quella di oggi (${productionLot(startDay)}). Avviare la lavorazione con il lotto ${lot}?`)) return;
                }
                action = { type: 'production.start', code: code.trim(), operator: str('operator'), ident: str('ident'), lotCode: lot, expiry: fixedLot ? '' : str('expiry'), ...(continuing ? { continueLot: true } : {}), ...(str('labelId') ? { labelId: str('labelId') } : {}), counting: str('counting') === 'device' ? 'device' : 'manual' };
                break;
            }
            case 'ident':
                action = { type: 'production.ident', sessionId: id, ident: str('ident') };
                break;
            case 'scrap':
                action = { type: 'lot.scrap', lotId: id, quantity: num('quantity'), fromBlocked: fd.get('fromBlocked') === 'on', reason: str('reason'), responsible: str('responsible') };
                break;
            case 'consume':
                action = { type: 'lot.consume', lotId: id, quantity: num('quantity'), reason: str('reason'), responsible: str('responsible') };
                break;
            case 'return': {
                // Ricontrollo del giro 4: il cartello RESO si stampa solo dopo che il reso è registrato (un reso rifiutato,
                // per esempio con un DDT che il gestionale non conosce, non stampa niente), con area e riferimento del record.
                // Giro 6: il reso appena salvato si cerca per articolo, codice lotto e riferimento (l'ultimo che li ha tutti e tre).
                const productId = str('productId'); const lotCode = str('lotCode'); const reference = str('reference');
                const ok = await act({ type: 'lot.return', lot: { productId, code: lotCode, expiry: str('expiry'), area: str('area'), quantity: num('quantity') }, reason: str('reason'), reference });
                const latest = trial ? trialRef.current : applied.current?.state;
                const lot = ok && fd.get('printSign') === 'on' ? [...(latest?.lots ?? [])].reverse().find(l => l.returnRef === reference && l.productId === productId && l.code === lotCode) : undefined;
                const p = product(productId);
                if (lot) setSignJob({ code: p?.code ?? '', name: p?.name ?? '', lot: lot.code, quantity: lot.returnQty ?? lot.blocked, unit: p?.unit ?? '', reference: lot.returnRef ?? '', area: lot.area, day: today.split('-').reverse().join('/'), printedAt: new Date().toISOString(), trial: Boolean(trial) });
                return;
            }
            case 'correct':
                action = { type: 'production.adjust', sessionId: id, delta: num('delta'), reason: str('reason'), responsible: str('responsible') };
                break;
            case 'count':
                action = { type: 'production.count', sessionId: id, cartons: num('cartons') };
                break;
            case 'close':
                action = { type: 'production.close', sessionId: id, ...(num('scrapCartons') > 0 ? { scrapCartons: num('scrapCartons') } : {}), ...(str('note') ? { note: str('note') } : {}), ...(str('override') ? { override: str('override'), cartons: num('cartons') } : {}) };
                break;
            case 'block': {
                // «Annulla pronto e blocca» (Teo, 15/12/2026): gli ordini pronti dell'elenco mostrato, in un solo evento.
                if (((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.name === 'unprepare') {
                    const ids = blockReadyOrders(state, id).orders.map(o => o.id);
                    const blockAction: Action = { type: 'lot.block', lotId: id, blocked: num('blocked'), unprepare: ids };
                    // Rompi.log caso 13: gli ordini possono prendere subito altri lotti; il messaggio lo dice (stesse regole del server).
                    let taken = '';
                    try { taken = blockReadyTaken(state, applyAction(state, blockAction, { actor: TRIAL_ACTOR }), ids); } catch { taken = ''; }
                    await act(blockAction, `Pronto annullato e lotto bloccato.${taken ? ' ' + taken : ''}`);
                    return;
                }
                action = { type: 'lot.block', lotId: id, blocked: num('blocked') };
                break;
            }
            case 'transfer':
                // Giro 4: un reso torna merce buona solo con «Esito del reso» (amministrazione); «Metti da parte» lo lascia in quarantena.
                if (state.lots.find(l => l.id === id)?.returnRef) action = str('returnMove') === 'release'
                    ? { type: 'lot.returnRelease', lotId: id, quantity: num('quantity'), area: str('area'), reason: str('reason'), responsible: str('responsible') }
                    : { type: 'lot.transfer', lotId: id, quantity: num('quantity'), area: str('area'), keepReturn: true };
                else action = { type: 'lot.transfer', lotId: id, quantity: num('quantity'), area: str('area') };
                break;
            case 'returndoc':
                action = { type: 'lot.returnOutcome', returnDoc: id, outcome: str('outcome') === 'scrap' ? 'scrap' : 'release', ...(str('area') ? { area: str('area') } : {}), reason: str('reason'), responsible: str('responsible') };
                break;
            case 'adjust':
                action = { type: 'lot.adjust', lotId: id, delta: num('delta'), reason: str('reason'), responsible: str('responsible') };
                break;
            case 'document':
                action = { type: 'order.document', orderId: id, documentRef: str('documentRef') };
                break;
            case 'prepare': {
                // Conferma del carico (F3): la bozza diventa l'azione (lib/load-confirm.ts), sempre con righe esplicite: se
                // l'ordine è cambiato nel frattempo il server lo dice, niente si salva e la bozza resta.
                const order = state.orders.find(o => o.id === id);
                if (!order) { setError('Ordine non trovato: ricarica la pagina.'); return; }
                const sheetBlock = sheetStatus(order, confirmDraft.sheet).blocked;
                if (sheetBlock) { setError(sheetBlock === 'reprint' ? SHEET_REPRINT_TEXT : SHEET_MISSING_TEXT); return; }
                const { built, problems } = buildConfirm(state, order, withLoad(confirmDraft), isAdmin ? 'amministrazione' : 'laboratorio', today, rowLabelOf(order));
                if (!built) { setConfirmDraft(d => ({ ...d, tried: true })); setError(problems[0]?.text ?? 'Controlla le righe.'); return; }
                const ok = await sendPrepare(order, built.action, built.partial);
                // Cartone rotto deciso: dopo il salvataggio si apre lo scarto già compilato (R7, secondo salvataggio).
                if (ok && built.brokenDecided > 0) openBrokenScrap(order.id);
                return;
            }
            case 'unprepare': {
                // «Correggi la conferma» (F3): si annulla il pronto e si riapre la conferma con le righe di quella annullata.
                const order = state.orders.find(o => o.id === id);
                const seed = modal.mode === 'correzione' && order?.prepared ? seedDraft(order.prepared, state) : undefined;
                const ok = await act({ type: 'order.unprepare', orderId: id, reason: str('reason') }, seed ? 'Pronto annullato: correggi la conferma' : 'Pronto annullato');
                if (ok && seed) { open('prepare', id); setConfirmDraft(seed); setPrepareDiff(true); }
                return;
            }
            case 'brokenscrap': {
                const order = state.orders.find(o => o.id === id);
                const entry = order && modal.broken ? openBroken(order).find(b => b.n === modal.broken!.n && b.lotId === modal.broken!.lotId) : undefined;
                if (!order || !entry) { setError('Lo scarto di questo cartone è già registrato: chiudi la finestra.'); return; }
                const later = str('later');
                const built = brokenScrapAction(order, entry, { responsible: str('responsible'), reason: str('reason'), later: later === 'si' || later === 'no' ? later : '' });
                if (!built.action) { setError(built.error ?? 'Controlla lo scarto.'); return; }
                if (await act(built.action, 'Scarto del cartone rotto registrato')) openBrokenScrap(order.id);
                return;
            }
            case 'dispatch': {
                // Carichi 7/9: il documento è quello emesso in TeamSystem (sola lettura), niente riferimento libero.
                const order = state.orders.find(o => o.id === id);
                if (!order) { setError('Ordine non trovato: ricarica la pagina.'); return; }
                const built = dispatchAction(fd, order, state, today);
                if ('error' in built) { setError(built.error); return; }
                await act(built.action, dispatchMessage(built.action, order));
                return;
            }
            case 'cancel': {
                const choice = str('cancelReason');
                if (choice === 'Altro' && !str('cancelNote')) { setError('Con «Altro» scrivi il motivo dell’annullamento.'); return; }
                action = { type: 'order.cancel', orderId: id, reason: choice === 'Altro' ? `Altro: ${str('cancelNote')}` : choice };
                break;
            }
            default: return;
        }
        await act(action);
    }
    const selectedLot = modal?.id ? lotsById.get(modal.id) : undefined;
    const blockReady = modal?.type === 'block' && selectedLot && !selectedLot.returnRef ? blockReadyOrders(state, selectedLot.id) : undefined;
    const blockLimit = blockReady?.orders.length && selectedLot ? blockReadyLimit(state, selectedLot.id) : 0;
    const blockWanted = selectedLot ? Number(blockDraft?.id === selectedLot.id ? blockDraft.value : selectedLot.blocked) : 0;
    const selectedOrder = state.orders.find(o => o.id === modal?.id);
    const selectedCustomer = (state.customers ?? []).find(c => c.id === modal?.id);
    // The reader may give the article code or the EAN under the barcode.
    const matched = code.trim() ? productByScan(state, code) : undefined;
    // Un solo lotto per prodotto e giorno; «continua il lotto» dell'ultimo giorno di produzione entro 7 giorni (Teo, 28/11/2026).
    const todaysLot = matched ? todayLotFor(state, matched.id, today) : undefined;
    // R6 (revisione del reparto, 18/12/2026): un lotto FERMO non si propone da continuare (il server lo rifiuta) e il
    // «Lotto diverso» si controlla subito come sull'iPad, con il messaggio prima di «Conferma e avvia».
    const prevFound = matched && !todaysLot ? previousLotFor(state, matched.id, today) : undefined;
    const prevLot = matched ? continuableLot(state, matched.id, today) : undefined;
    const prevHeld = Boolean(matched && prevFound && lotHeld(state, matched.id, prevFound.lotCode));
    const continuing = Boolean(prevLot && matched && lotChoice === matched.id);
    const lotProblem = matched && !todaysLot && !continuing ? officeLotProblem(state, matched.id, manualLot, today) : undefined;
    // R2 anche nell'ufficio (verificatore della PR #92): lotto di oggi FERMO → avviso giallo come sull'iPad, l'avvio resta permesso.
    const todayHeldWarning = matched ? officeTodayLotHeld(state, matched.id, manualLot, continuing, today) : undefined;
    // Lotto e scadenza mostrati = quelli che userà il server (officeStartLot): un «Lotto diverso» già in magazzino tiene la
    // sua scadenza (manualLotCheck), uno nuovo parte dalla data del lotto (verificatore della PR #91, 18/12/2026).
    const startLot = matched ? officeStartLot(state, matched.id, !todaysLot && !continuing ? manualLot : '', continuing, today) : undefined;
    const manualDay = startLot?.manual ? productionLotDay(startLot.lotCode) : undefined;
    const autoLot = startLot?.lotCode ?? productionLot(today);
    const autoExpiry = startLot?.expiry ?? '';
    const labelChoices = matched ? labelsFor(state, matched.code) : [];
    const lastIdent = matched ? [...state.sessions].filter(s => s.productId === matched.id && s.ident).sort((a, b) => a.startedAt.localeCompare(b.startedAt)).at(-1)?.ident : undefined;
    const loadArea = productionArea(state);
    const loadNote = state.settings?.autoLoad === false ? 'Carico automatico disattivato: dopo la chiusura registra l’entrata a mano.' : !loadArea ? 'Area di carico non impostata: la chiusura non carica il magazzino finché l’amministrazione non la sceglie in Configurazione → Produzione ed etichette.' : `Alla chiusura i cartoni buoni (letti − scarti) vengono caricati in magazzino, nel lotto della lavorazione, in ${loadArea}.`;
    const matchedOther = !matched && code.trim() ? state.products.find(p => p.code === code.trim().toUpperCase() || (!!p.ean && p.ean === code.trim())) : undefined;
    // Ricerca in «Giacenze e lotti»: come il campo che si scrive (lib/item-search.ts), maiuscole, accenti e punteggiatura non contano; c'è anche l'EAN.
    const words = foldSearchText(search).split(' ').filter(Boolean);
    const lotState = (l: State['lots'][number]) => { const expired = Boolean(l.expiry && l.expiry < today); return { expired, soon: !expired && Boolean(l.expiry && l.expiry <= addDays(today, 7)), blocked: l.blocked > 0, available: index.lot(l.id).available > 0 }; };
    const stockedLots = state.lots.filter(l => l.quantity > 0 || l.blocked > 0);
    const lotCounts = { all: stockedLots.length, expired: stockedLots.filter(l => lotState(l).expired).length, soon: stockedLots.filter(l => lotState(l).soon).length, blocked: stockedLots.filter(l => lotState(l).blocked).length, available: stockedLots.filter(l => lotState(l).available).length };
    const areas = [...new Set(state.lots.map(l => l.area))];
    // First to expire first (FEFO); lots without expiry last.
    const filteredLots = state.lots.filter(l => { if (lotFilter !== 'all' && !lotState(l)[lotFilter]) return false; if (areaFilter && l.area !== areaFilter) return false; const p = product(l.productId); const hay = foldSearchText(`${p?.name ?? ''} ${p?.code ?? ''} ${p?.ean ?? ''} ${l.code} ${l.area}`); return words.every(w => hay.includes(w)); }).sort((a, b) => (a.expiry || '9999-99-99').localeCompare(b.expiry || '9999-99-99') || a.code.localeCompare(b.code));
    // Per prodotto: i numeri dell'articolo cambiano solo con l'area (filtro e ricerca scelgono cosa elencare).
    const areaLots = areaFilter ? state.lots.filter(l => l.area === areaFilter) : state.lots;
    /**
     * Pronto (sempre con righe esplicite). E1: su un ordine «Aspetta tutto» un pronto che lascia qualcosa (da produrre o
     * righe ridotte) chiede conferma; con il sì il server lo segna «Parte subito quello che c'è».
     */
    type PreparePayload = Omit<Extract<Action, { type: 'order.prepare' }>, 'type' | 'orderId'>;
    async function sendPrepare(order: State['orders'][number], payload: PreparePayload, partialHint?: boolean) {
        const open = new Map(openOrderLines(order).map(l => [l.lotId, l.quantity - l.shipped]));
        const lines = payload.lines ?? [];
        const partial = partialHint ?? (orderToProduceTotal(order) > 0 || lines.some(l => l.quantity < (open.get(l.lotId) ?? 0)));
        let confirmPartial = false;
        // Scelta mai fatta (da produrre arrivato con un rilascio): la stessa conferma, poi «Parte subito».
        const ask = needsPartialConfirm(order, partial);
        if (ask === 'scelta') { if (!(await askInApp('Il cliente non ha ancora scelto se aspettare tutto: parte subito quello che c’è?', 'Sì, parte subito quello che c’è', 'No, torna alla conferma'))) return false; confirmPartial = true; }
        else if (ask === 'tutto') { if (!(await askInApp('Il cliente aveva chiesto tutto insieme: parte lo stesso?', 'Sì, parte lo stesso', 'No, torna alla conferma'))) return false; confirmPartial = true; }
        const ok = await act({ type: 'order.prepare', orderId: order.id, ...payload, ...(confirmPartial ? { confirmPartial: true } : {}) }, `Carico confermato · Pronto per l’uscita ${exitOf(order)}`);
        // Collaudo A+B (F3): la bozza salvata nel browser non serve più.
        if (ok) clearStoredDraft(browserDraftStorage(), order.id);
        return ok;
    }
    /** Numero della riga del foglio (R1…) per i messaggi della conferma. */
    const rowLabelOf = (order: State['orders'][number]) => { const rows = new Map(sheetRows(state, order, today).map(r => [r.lotId, r.r])); return (lotId: string) => rows.get(lotId) ?? 'Riga senza numero'; };
    /**
     * Scarto del cartone rotto (R7 v4): si apre compilato il primo cartone deciso e non scartato dell'ordine, letto dallo
     * stato appena salvato; senza cartoni da scartare non si apre niente. Solo amministrazione (lot.scrap).
     */
    function openBrokenScrap(orderId: string, pick?: { n: number; lotId: string }) {
        const latest = (trial ? trialRef.current : applied.current?.state) ?? state;
        const order = latest.orders.find(o => o.id === orderId);
        if (!order || !can('lot.scrap')) return;
        const entry = pick ? openBroken(order).find(b => b.n === pick.n && b.lotId === pick.lotId) : brokenToScrap(order, 'amministrazione').find(b => !b.decide);
        if (!entry) return;
        open('brokenscrap', orderId); setModal({ type: 'brokenscrap', id: orderId, broken: { n: entry.n, lotId: entry.lotId } });
    }
    /** Dal pronto a «Lotto preso diverso», con il lotto scritto già scelto (simulazioni del 14/12: il lotto diverso non si perde). */
    function openSwap(orderId: string, lotId?: string) { open('swaplot', orderId); setSwapFrom(lotId ?? ''); setSwapNonce(n => n + 1); }
    /** Nuovo ordine: almeno una riga va oltre la merce valida libera (passo 2: quella parte è «da produrre»). */
    const orderMissing = (rows: { productId: string; quantity: number }[], date: string) => rows.some(r => r.productId && r.quantity > 0 && allocateFefo(state, r.productId, r.quantity, today, undefined, date || undefined).missing > 0);
    // Riporti (PR F, F16): quelli in attesa del cliente scelto entrano da soli (righe sommate come fa il server);
    // «Parte subito e riporta il resto» solo con l'interruttore acceso e un cliente dell'anagrafica.
    const orderCarryWaiting = modal?.type === 'order' ? customerCarryovers(state, orderHead.who === 'registry' ? orderHead.customerId : '') : [];
    const orderAllRows = carryRows(orderRows, orderCarryWaiting, carryChoices);
    const orderCarryTaken = carryTaken(orderCarryWaiting, carryChoices);
    const orderCarryAllowed = state.carichi?.carryEnabled === true && orderHead.who === 'registry' && Boolean(orderHead.customerId);
    const orderCarryRest = orderWaitAll === 'riporta' && orderCarryAllowed;
    const orderNeedRows = orderCarryRest ? carryRestRows(state, orderAllRows, today, orderDate) : orderAllRows;
    const printPick = (kind: 'sheet' | 'sign', ids: string[]) => { if (ids.length) setPickJob({ kind, ids, at: new Date(now).toISOString(), ns: Object.fromEntries(ids.map(id => { const o = state.orders.find(x => x.id === id); return [id, o ? { n: exitOf(o), docs: orderShipments(o).length, code: orderSheetCode(o) } : { n: 1, docs: 0 }]; })) }); };
    /** Stampe del carico (carichi 6/9): schede per cliente in ordine di carico, fogli dei mezzi, cartelli, bolla, elenco. Promemoria per ogni ordine e per ogni piano. */
    const printCarichi = (job: CarichiJob) => { const ids = jobOrderIds(state, job, today); if (job.kind === 'carico' && !ids.length) { setToast('Nessun carico da stampare per oggi: metti un giorno di consegna agli ordini o assegnali nel Calendario.'); return; } if (job.kind === 'cartelli' && !sheetsCount(state, job, today).cartelli) { setToast('Nessun cartello da stampare per oggi: metti un giorno di consegna agli ordini o assegnali nel Calendario.'); return; } setPickJob({ kind: 'carichi', job, ids, at: new Date(now).toISOString(), plans: jobPlans(state, job, today), ns: Object.fromEntries(ids.map(id => { const o = state.orders.find(x => x.id === id)!; return [id, { n: exitOf(o), docs: orderShipments(o).length, code: orderSheetCode(o), plan: planMark(o) }]; })) }); };
    markPrinted.current = job => {
        const sheets = job.ids.flatMap(id => { const x = job.ns[id]; return x?.code ? [{ orderId: id, n: x.n, docs: x.docs, code: x.code, plan: x.plan ?? '-' }] : []; });
        if (sheets.length || job.plans.length) void act({ type: 'load.printed', plans: job.plans, sheets }, 'Stampa dei carichi registrata: anche gli altri vedono se va ristampata');
    };
    /** Promemoria di un ordine: il più recente fra questo browser e lo stato (stampe dei carichi, giro 4). */
    const printedOf = (id: string): PickPrinted | undefined => { const a = pickPrinted[id]; const b = state.loadPrints?.sheets[id]; return !b ? a : !a || b.at > a.at ? b : a; };
    /** «Stampa fogli di oggi, domani e senza data»: ordini da preparare con data fino a domani (anche in ritardo) o senza data; chiede prima di ristampare. */
    function printDueSheets() {
        const due = pickBatch(state.orders, addDays(today, 1));
        if (!due.length) { setToast('Nessun ordine da preparare per oggi, domani o senza data.'); return; }
        // «Già stampato» solo se il promemoria è della stessa uscita e dopo l'ultima partenza (anche una correzione).
        const fresh = due.filter(o => !printedCurrent(printedOf(o.id), o));
        let ids = fresh.map(o => o.id);
        const old = due.length - fresh.length;
        if (old && confirm(`${old === 1 ? 'Un ordine ha' : `${old} ordini hanno`} già il foglio mandato in stampa. Ristampare anche ${old === 1 ? 'quello' : 'quelli'}?\n\nOK: ristampa tutti (${due.length}). Annulla: ${fresh.length ? `stampa solo ${fresh.length === 1 ? 'il nuovo' : `i ${fresh.length} nuovi`}` : 'non stampa niente'}.`)) ids = due.map(o => o.id);
        printPick('sheet', ids);
    }
    // «Manca…» (Teo, 14/12/2026: «ogni passo dice cosa manca e porta con un clic dove si sistema»): apre la schermata
    // giusta e mette il cursore sul campo. Niente si salva qui: si sistema nella schermata aperta, con i suoi controlli.
    function openFix(dove: Dove) {
        setError(''); const nonce = Date.now();
        switch (dove.kind) {
            case 'cliente': go('customers'); setCustomerFocus({ ...(dove.customerId ? { customerId: dove.customerId } : {}), campo: dove.campo, nonce }); return;
            case 'articolo': go('inventory'); setTab('catalog'); setCatalogFocus({ code: productsById.get(dove.itemId)?.code ?? '', id: dove.itemId, campo: dove.campo, nonce }); return;
            case 'pedane': setPalletsOrderId(dove.orderId); return;
            case 'mezzo': {
                const o = state.orders.find(x => x.id === dove.orderId); if (!o) return;
                // Il piano si cambia da ieri in avanti (loads-panel): un ordine in ritardo o senza giorno si mette nel giorno di oggi.
                const day = orderLoadDay(o); const editable = Boolean(day && day >= addDays(today, -1));
                const key = 'da-assegnare|' + stopKeyOf(o); const ref = 'ordine ' + o.id.slice(0, 8).toUpperCase() + ' ';
                go('loads'); setLoadsDay(editable ? day! : today);
                setFieldFocus({ view: 'loads', nonce, find: () => {
                    if (!editable) {
                        // «Senza giorno» o «In ritardo, non partiti»: il cursore su «Metti in questo giorno» dell'ordine.
                        const row = [...document.querySelectorAll<HTMLElement>('.loads-extra-list li')].find(li => li.querySelector('.loads-extra-name')?.textContent === o.customer && Boolean(li.textContent?.includes(ref)));
                        return row?.querySelector<HTMLElement>('button') ?? null;
                    }
                    // La fermata ancora senza mezzo: si apre il suo «Altro» e il cursore va su «Metti su un altro mezzo».
                    const stop = document.querySelector<HTMLElement>(`li.stop[data-stop="${CSS.escape(key)}"]`); if (!stop) return null;
                    const menu = stop.querySelector<HTMLDetailsElement>('details.stop-menu'); const select = menu?.querySelector('select') as HTMLElement | null | undefined;
                    if (menu && select) { menu.open = true; return select; }
                    return stop.querySelector<HTMLElement>('summary') ?? stop;
                } });
                return;
            }
            case 'lotto': go('inventory'); setTab('lots'); setStockView('lot'); setLotFilter('all'); setAreaFilter(''); setSearch(dove.lotCode); return;
            // «Da chiarire» su un ordine non ancora pronto: si apre la finestra del pronto (la conferma del carico).
            case 'conferma': { const o = state.orders.find(x => x.id === dove.orderId); if (o && o.status !== 'prepared') open('prepare', o.id); return; }
            // Scarto già compilato con brokenOf (F3): solo l'amministrazione (lot.scrap).
            case 'scarto': openBrokenScrap(dove.orderId, { n: dove.n, lotId: dove.lotId }); return;
            // ATP del mezzo (simulazione lunga, 14/12): Configurazione, sul pulsante «Modifica» di quel mezzo.
            case 'atp': go('settings'); setFieldFocus({ view: 'settings', nonce, find: () => [...document.querySelectorAll<HTMLButtonElement>('.veh-actions button')].find(x => x.getAttribute('aria-label') === `Modifica ${dove.vehicleName}`) ?? null }); return;
            case 'lottoPreso': openSwap(dove.orderId, dove.lotId); return;
            case 'impostazioni': go('settings'); setFieldFocus({ view: 'settings', nonce, find: () => [...document.querySelectorAll<HTMLInputElement>('input[role="switch"]')].find(x => x.closest('label')?.textContent?.includes('Codici dei clienti uguali a TeamSystem')) ?? null }); return;
        }
    }
    /** Chi può andare a sistemare: il laboratorio non apre anagrafica, catalogo e Configurazione (sola lettura della mancanza). */
    const canFix = (dove: Dove) => dove.kind === 'scarto' ? can('lot.scrap') : dove.kind === 'conferma' ? can('order.prepare') && state.orders.some(o => o.id === dove.orderId && o.status !== 'prepared') : dove.kind === 'pedane' ? can('order.pallets') : dove.kind === 'mezzo' ? can('load.plan') : dove.kind === 'lotto' ? true : dove.kind === 'lottoPreso' ? can('order.swapLot') : dove.kind === 'cliente' ? can('customer.add') : dove.kind === 'articolo' ? can('product.add') : isAdmin;
    // Il campo compare dopo il cambio di schermata: si cerca per qualche fotogramma, poi si lascia stare (niente errori).
    useEffect(() => {
        if (!fieldFocus || view !== fieldFocus.view) return;
        let frame = 0; let tries = 0;
        const look = () => { const el = fieldFocus.find(); if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); setFieldFocus(null); return; } if (++tries < 30) frame = requestAnimationFrame(look); else setFieldFocus(null); };
        frame = requestAnimationFrame(look);
        return () => cancelAnimationFrame(frame);
    }, [fieldFocus, view]);
    const flowOf = (o: State['orders'][number]): OrderFlow => orderFlow(state, o, today);
    // Mancanze per scheda: tabelle fatte una volta per tutto l'elenco, senza la conferma delle impostazioni (si dice nella finestra TeamSystem).
    const mancanzeDi = tsMancanzeDiOrdine(state, today);
    const orderProps = { carryInfo: isAdmin, flowOf, mancanze: mancanzeDi, onFix: openFix, canFix, today, product, can, disabled, onPrepare: (orderId: string) => open('prepare', orderId), onOpen: (type: 'dispatch' | 'document' | 'cancel' | 'unprepare' | FixKind, orderId: string, mode?: 'correzione') => open(type, orderId, mode), onPickSheet: (orderId: string) => printPick('sheet', [orderId]), onSign: (orderId: string) => printPick('sign', [orderId]), printed: (orderId: string) => { const o = state.orders.find(x => x.id === orderId); const p = printedOf(orderId); return o && printedCurrent(p, o) ? p : undefined; }, superseded: (orderId: string) => { const o = state.orders.find(x => x.id === orderId); return Boolean(o && pickSheetSuperseded(printedOf(orderId), o)); }, onWaitAll: (orderId: string, waitAll: boolean) => { void act({ type: 'order.waitAll', orderId, waitAll }, waitAll ? 'Il cliente aspetta tutto' : 'Parte subito quello che c’è'); }, onPallets: (id: string) => { setError(''); setPalletsOrderId(id); }, palletsInfo: (o: State['orders'][number]) => { const info = orderPalletsInfo(state, o); return { text: orderPalletsText(state, info.pallets), count: info.pallets.length, source: info.source, stale: info.stale }; } };
    function orderCard(o: State['orders'][number], extraLots?: Map<string, State['lots'][number]>) {
        return <OrderCard key={o.id} order={o} lots={id => lotsById.get(id) ?? extraLots?.get(id)} {...orderProps}/>;
    }
    // Avvisi del flusso (F8a, lib/flow-alerts.ts): calcolati adesso, niente si salva. I rossi vanno anche nella fascia in
    // cima a ogni pagina e nel titolo della scheda del browser; ogni avviso porta con un clic all'ordine.
    const alerts = loaded || trial ? flowAlerts(state, now, today) : [];
    const redAlerts = alerts.filter(a => a.tone === 'stop');
    const titlePrefix = flowTitlePrefix(alerts);
    const baseTitle = useRef('');
    useEffect(() => {
        baseTitle.current ||= document.title.replace(/^\(!\) .*? – /, '');
        document.title = titlePrefix ? `${titlePrefix} – ${baseTitle.current}` : baseTitle.current;
    }, [titlePrefix]);
    const alertOrders = new Set(alerts.filter(a => a.kind === 'scaricare' || a.kind === 'chiarire').map(a => a.orderId));
    const openOrderOf = (orderId: string) => { setError(''); go('orders'); setOrderFilter('all'); setSearch(orderId.slice(0, 8)); };
    /** Pedane da aggiornare: chi può correggerle apre «Correggi le pedane» sull'uscita; gli altri vanno all'ordine. */
    const alertRun = (a: FlowAlert) => a.kind === 'pedane' && can('order.palletsFix')
        ? { action: 'Aggiorna le pedane', run: () => { open('palletsfix', a.orderId); setModal({ type: 'palletsfix', id: a.orderId, exit: a.n }); } }
        : { action: 'Apri l’ordine', run: () => openOrderOf(a.orderId) };
    const alertItem = (a: FlowAlert): QueueItem => ({ key: 'flusso-' + a.key, tone: a.tone, icon: a.kind === 'chiarire' ? CircleAlert : a.kind === 'freddo' ? Clock : a.kind === 'scaricare' ? Truck : TriangleAlert, title: a.title, detail: a.detail, ...alertRun(a) });
    // «Da fare adesso»: what needs attention, most urgent first, each with its operation.
    type QueueItem = { key: string; tone: 'stop' | 'warn' | 'info'; icon: typeof Box; title: string; detail: string; action: string; run?: () => void; needs?: Action['type'] };
    const tomorrow = addDays(today, 1);
    const queue: QueueItem[] = redAlerts.map(alertItem);
    for (const l of state.lots) { const p = product(l.productId); if (l.quantity > 0 && l.expiry && l.expiry < today) queue.push({ key: 'exp' + l.id, tone: 'stop', icon: Ban, title: `Lotto ${l.code} scaduto`, detail: `${p?.name}: ${n(l.quantity)} ${p?.unit} in ${l.area}`, action: 'Registra scarto', run: () => open('scrap', l.id), needs: 'lot.scrap' }); }
    // Ordini: pronti alla partenza, residui da preparare (uscita successiva), da preparare. I residui «senti il cliente» dopo.
    const askLater: QueueItem[] = [];
    // Prima del pronto: «Conferma il carico», oppure «Rifai le pedane» quando le pedane scelte non valgono più (stesso pulsante della scheda).
    const prepareStep = (o: State['orders'][number], flow: OrderFlow): Pick<QueueItem, 'action' | 'run' | 'needs'> => flow.primary === 'pallets'
        ? { action: flow.label, run: () => { setError(''); setPalletsOrderId(o.id); }, needs: 'order.pallets' }
        : { action: 'Conferma il carico', run: () => open('prepare', o.id), needs: 'order.prepare' };
    for (const o of state.orders) {
        const exit = exitOf(o); const exitText = exit > 1 ? ` (uscita ${exit})` : '';
        // Percorso in 6 passi (lib/order-flow.ts): titolo e azione dal passo attuale, come nella scheda dell'ordine; un pronto
        // senza documento propone la scheda TeamSystem o il numero, mai la partenza (docs/CARICHI.md:55).
        // F8a: «Da scaricare» e «Da chiarire» sono già voci del flusso (in cima se rosse): niente doppione dello stesso ordine.
        if (alertOrders.has(o.id)) continue;
        const flow = orderFlow(state, o, today); const where = flow.current >= 0 ? `Passo ${flow.current + 1} di ${FLOW_STEPS.length} · ${FLOW_STEPS[flow.current]} · ` : '';
        if (o.status === 'prepared') {
            const step = flow.primary === 'dispatch' ? { title: o.delivery === 'ritira' ? 'Pronto per il ritiro' : 'Pronto alla partenza', icon: Truck, run: () => open('dispatch', o.id), needs: 'order.dispatch' as const }
                : flow.primary === 'tsNumber' ? { title: 'Numero del documento da salvare', icon: FileText, run: () => open('tsissue', o.id), needs: 'ts.issue' as const }
                : { title: 'Da copiare in TeamSystem', icon: FileText, run: () => { setError(''); setTsOpen({ orderIds: [o.id] }); }, needs: 'ts.send' as const };
            queue.push({ key: 'o' + o.id, tone: 'info', icon: step.icon, title: `${step.title}: ${o.customer}${exitText}`, detail: `${where}${orderDeliveryText(o)}, ${orderDateText(o).toLocaleLowerCase('it')}`, action: flow.label, run: step.run, needs: step.needs });
        }
        // Passo 2 (B11, E1): «in attesa di produzione» (niente da preparare, oppure «Aspetta tutto»): nessuna voce qui.
        else if (orderWaitsProduction(o) || ((o.status === 'partial' || o.status === 'reserved') && !openOrderLines(o).length)) continue;
        else if (o.status === 'partial') {
            const shipments = orderShipments(o); const sent = shipments.reduce((t, sh) => t + sh.quantities.reduce((a, q) => a + q.quantity, 0), 0); const last = shipments.at(-1);
            const item: QueueItem = { key: 'o' + o.id, tone: 'warn', icon: Truck, title: `${asksCustomer(o) ? 'Residuo: senti il cliente' : 'Residuo da preparare'}: ${o.customer} (uscita ${exit})`, detail: `${where}già partiti ${n(sent)}${last ? ` il ${date(last.at.slice(0, 10))}` : ''}, ${o.delivery === 'ritira' ? 'ritira il cliente' : o.delivery === 'noi' ? 'la consegniamo noi' : orderDeliveryText(o)}${orderChoicePending(o) ? ', scelta del cliente da fare (parte subito o aspetta tutto)' : ''}`, ...prepareStep(o, flow) };
            (asksCustomer(o) ? askLater : queue).push(item);
        }
        else if (o.status === 'reserved' && (!o.date || o.date <= tomorrow)) queue.push({ key: 'o' + o.id, tone: 'info', icon: ClipboardList, title: `Da preparare: ${o.customer}`, detail: `${where}${o.delivery ? (o.delivery === 'ritira' ? 'Ritira il cliente' : 'La consegniamo noi') + ', ' : ''}${!o.date ? 'senza data (decide il magazziniere)' : o.date < today ? `data consigliata ${date(o.date)} (passata)` : o.date === today ? 'data consigliata: oggi' : 'data consigliata: domani'}, ${o.lines.length} ${o.lines.length === 1 ? 'riga' : 'righe'}${orderChoicePending(o) ? ', scelta del cliente da fare (parte subito o aspetta tutto)' : ''}`, ...prepareStep(o, flow) });
    }
    queue.push(...askLater);
    // TeamSystem (solo amministrazione): pronti da passare, documenti senza numero, dalle 17 il controllo di fine giornata.
    if (isAdmin) {
        // Pronti da passare e documenti senza numero: una voce per ordine qui sopra (orderFlow), con la stessa parola della scheda.
        // Giro 1 (punto 3): promemoria che restano finché l'amministrazione non li chiude (nessuna lettura in più).
        const fixes = state.tsFixes ?? [];
        // Giro 2 (punto 6): da 200 voci un avviso, prima che al tetto (300) la più vecchia esca dalla lista.
        if (fixes.length >= TS_FIXES_WARN) queue.push({ key: 'ts-correggere-pieno', tone: 'warn', icon: TriangleAlert, title: `Lista «Da correggere in TeamSystem» quasi piena: ${fixes.length} su ${TS_FIXES_MAX}`, detail: 'Chiudi le voci già sistemate: oltre il massimo la più vecchia esce dalla lista (lo storico lo scrive).', action: 'Apri', run: () => setTsOpen({ tab: 'correggere' }), needs: 'ts.fixDone' });
        if (fixes.length) queue.push({ key: 'ts-correggere', tone: 'warn', icon: FileText, title: `Da correggere in TeamSystem: ${fixes.length}`, detail: fixes.at(-1)!.text, action: 'Apri', run: () => setTsOpen({ tab: 'correggere' }), needs: 'ts.fixDone' });
        if (Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Rome' }).format(new Date(now))) >= 17) {
            const evening = eveningCheck(state, today, today);
            for (const l of EVENING_LISTS) if (evening[l.key].length) queue.push({ key: 'ts-sera-' + l.key, tone: 'warn', icon: FileText, title: `Fine giornata: ${l.title.toLocaleLowerCase('it')} (${evening[l.key].length})`, detail: evening[l.key][0].text, action: 'Apri TeamSystem', run: () => setTsOpen({}), needs: 'ts.issue' });
        }
    }
    // Giro 4 (punto 8): i resi dello stesso documento sono una voce sola, con un esito per tutto il documento.
    const returnGroups = new Map<string, typeof state.lots>();
    for (const l of state.lots) if (l.blocked > 0 && l.returnRef && l.returnDoc) { const list = returnGroups.get(l.returnDoc) ?? []; list.push(l); returnGroups.set(l.returnDoc, list); }
    for (const [key, list] of returnGroups) {
        const units = new Map<string, number>(); for (const l of list) { const u = product(l.productId)?.unit ?? ''; units.set(u, (units.get(u) ?? 0) + l.blocked); }
        const what = [...units].map(([u, q]) => `${n(q)} ${u}`.trim()).join(' + ');
        queue.push({ key: 'rd' + key, tone: 'warn', icon: TriangleAlert, title: `Reso da controllare: ${what} con ${returnDocText(key)}`, detail: `${list.length === 1 ? '1 riga' : `${list.length} righe`}: ${list.slice(0, 3).map(l => `${product(l.productId)?.code} lotto ${l.code} × ${n(l.blocked)} in ${l.area}`).join('; ')}${list.length > 3 ? `; e altre ${list.length - 3}` : ''}. Un solo esito per tutto il documento: merce buona o scarto.`, action: 'Esito del reso', run: () => open('returndoc', key), needs: 'lot.returnOutcome' });
    }
    for (const l of state.lots) { const p = product(l.productId); if (l.blocked > 0 && l.returnRef) { if (l.returnDoc) continue; queue.push({ key: 'b' + l.id, tone: 'warn', icon: TriangleAlert, title: `Reso da controllare: ${n(l.blocked)} ${p?.unit} del lotto ${l.code}`, detail: `${p?.code} ${p?.name}, ${l.area}, ${l.returnRef}: se è buono rimettilo con la merce buona, altrimenti scartalo`, action: 'Esito del reso', run: () => open('transfer', l.id), needs: 'lot.returnRelease' }); continue; } if (l.blocked > 0 && !(l.expiry && l.expiry < today)) queue.push({ key: 'b' + l.id, tone: 'warn', icon: TriangleAlert, title: `${n(l.blocked)} ${p?.unit} bloccati nel lotto ${l.code}`, detail: `${p?.name}, ${l.area}: da controllare, sbloccare o scartare`, action: 'Gestisci blocco', run: () => open('block', l.id), needs: 'lot.block' }); }
    for (const l of near) { if (l.expiry < today) continue; const p = product(l.productId); queue.push({ key: 'n' + l.id, tone: 'warn', icon: Clock, title: `Lotto ${l.code} in scadenza il ${date(l.expiry)}`, detail: `${p?.name}: ${n(l.quantity)} ${p?.unit} in ${l.area}`, action: 'Vedi lotto', run: () => { go('inventory'); setTab('lots'); setSearch(l.code); } }); }
    for (const p of lows) queue.push({ key: 'm' + p.id, tone: 'warn', icon: PackageMinus, title: `${p.name} sotto scorta`, detail: `Disponibili ${n(index.totals(p.id).available)} ${p.unit}, minimo ${n(p.minStock)}`, action: 'Registra entrata', run: () => open('receive', p.id) });
    // Carichi (pezzo 4): ATP dei mezzi attivi e spazio dei dati operativi.
    queue.push(...alerts.filter(a => a.tone === 'warn').map(alertItem));
    for (const a of atpAlerts(state.vehicles, today)) queue.push({ ...a, icon: Truck, action: 'Apri i mezzi', run: () => go('settings'), needs: 'vehicle.update' });
    { const a = stateAlert(trial ? null : stateBytes); if (a) queue.push({ ...a, key: 'spazio-dati', icon: Gauge, action: 'Apri', run: () => go('settings'), needs: 'carichi.update' }); }
    const cartonsToday = producedToday.reduce((a, s) => a + s.cartons, 0);
    const expiredCount = state.lots.filter(l => l.quantity > 0 && l.expiry && l.expiry < today).length;
    const availableProducts = state.products.filter(p => index.totals(p.id).available > 0).length;
    const dueSoon = openOrders.filter(o => o.date !== undefined && o.date <= tomorrow).length;
    const time = (v: string | number) => new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(new Date(v));
    const headingNote: Record<View, string> = {
        overview: new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Rome' }).format(new Date(now)),
        inventory: `${plural(state.products.length, 'articolo', 'articoli')}, ${plural(state.lots.filter(l => l.quantity > 0).length, 'lotto in giacenza', 'lotti in giacenza')}, ${plural(new Set(state.lots.map(l => l.area)).size, 'area', 'aree')}`,
        production: current ? `Linea 1 in lavorazione: ${current.productName}` : 'Linea 1 ferma. Identifica l’articolo per iniziare.',
        orders: `${plural(openOrders.length, 'ordine da completare', 'ordini da completare')}, ${n(dueSoon)} con data consigliata entro domani`,
        calendar: view === 'calendar' ? calendarNote(state, (calendarPick?.anchor ?? today).slice(0, 7), today) : '',
        loads: view === 'loads' ? loadsDraftHeading ?? loadsHeading(cachedDayLoads(state, loadsDay || today, today)) : '',
        customers: (() => { const all = state.customers ?? []; const active = all.filter(c => c.active).length; return `${plural(active, 'cliente attivo', 'clienti attivi')}${all.length > active ? `, ${plural(all.length - active, 'disattivato', 'disattivati')}` : ''}`; })(),
        history: trial ? `${n(trial.audit.filter(a => !isAuditContinuation(a)).length)} operazioni di prova, solo in questo browser` : `${n(archiveCounts.audit || 0)} operazioni registrate`,
        settings: 'Collegamenti, dispositivi del conta-cartoni e backup.',
        'magazzino-vivo': 'Letture della cella in tempo reale, sola lettura.',
    };
    function navButton(item: (typeof navigation)[number] | typeof liveNav) {
        const count = item.id === 'orders' ? openOrders.length : item.id === 'inventory' ? expiredCount + near.length + lows.length : item.id === 'loads' ? openStopsCount(cachedDayLoads(state, today, today)) : 0;
        return <button key={item.id} className={'nav-item ' + (view === item.id ? 'active' : '')} aria-current={view === item.id ? 'page' : undefined} onClick={() => go(item.id)}><item.icon size={18} aria-hidden="true"/><span>{item.name}</span>{count > 0 && <span className={'nav-count ' + (item.id === 'inventory' && expiredCount ? 'alert' : '')} aria-label={item.id === 'inventory' ? `${count} segnalazioni` : item.id === 'loads' ? `${count} fermate di oggi da partire` : `${count} aperti`}>{count}</span>}{item.id === 'production' && current && <span className="status-dot" aria-label="Lavorazione aperta"/>}</button>;
    }
    function paletteAction(a: PaletteAction) { if (a === 'product') { open('product'); return; } if (a === 'start' && modal?.type === 'start') return; open(a); }
    function paletteNavigate(v: PaletteView) { go(v); }
    return <div className={'app-shell' + (navHidden ? ' nav-hidden' : '') + (navAnimated ? ' nav-animated' : '') + (trial ? ' trial-on' : '')}>
 {pickJob && (pickJob.kind === 'carichi' ? <CarichiPrint state={state} job={pickJob.job} today={today} printedAt={pickJob.at}/> : <PickPrint state={state} orders={pickJob.ids.map(id => state.orders.find(o => o.id === id)).filter((o): o is State['orders'][number] => Boolean(o))} kind={pickJob.kind} today={today} printedAt={pickJob.at}/>)}
 {mobile && <button className="sidebar-backdrop" aria-label="Chiudi menu" onClick={() => setMobile(false)} />}
 <a className="skip-link" href="#contenuto">Vai al contenuto</a>
 <aside id="menu-laterale" className={'sidebar ' + (mobile ? 'open' : '')} aria-label="Menu"><a className="brand" href="#overview" onClick={e => { e.preventDefault(); go('overview'); }}><div className="brand-mark"><Wheat size={22} aria-hidden="true"/></div><div><div className="brand-name">prima colazione<span>.</span></div><div className="brand-sub">Stabilimento</div></div></a><nav aria-label="Navigazione principale"><div className="nav-label">Lavoro</div>{navigation.slice(0, 7).flatMap(item => item.id === 'loads' && palletsOn(state) ? [navButton(item), navButton(liveNav)] : [navButton(item)])}<div className="nav-label">Registro</div>{navigation.slice(7).map(navButton)}</nav><div className="sidebar-bottom"><div className={'site-status ' + (loaded && online ? '' : 'offline')}><span className="status-dot"/><div><b>{trial ? 'Modalità prova' : !online ? 'Offline' : loaded ? 'Archivio connesso' : 'Connessione…'}</b><small>{trial ? 'Nulla viene salvato' : 'Accesso: ' + roleNames[role]}</small><small>{current ? 'Linea 1 in lavorazione' : 'Linea 1 ferma'}</small></div></div><button className={'nav-item ' + (view === 'settings' ? 'active' : '')} aria-current={view === 'settings' ? 'page' : undefined} onClick={() => go('settings')}><Settings2 size={18} aria-hidden="true"/>Configurazione</button><button className={'nav-item ' + (trial ? 'active trial-nav' : '')} onClick={trial ? exitTrial : startTrial}>{trial ? <LogOut size={18} aria-hidden="true"/> : <FlaskConical size={18} aria-hidden="true"/>}{trial ? 'Esci dalla prova' : 'Modalità prova'}</button><a className="nav-item" href="/linea"><Tablet size={18} aria-hidden="true"/>App Linea (iPad)</a><button className="nav-item" onClick={() => open('help')}><CircleHelp size={18} aria-hidden="true"/>Guida rapida</button></div></aside>
 <div className="main-shell"><header className="topbar"><button className="icon-button nav-toggle" aria-label={navHidden ? 'Mostra il menu laterale' : 'Nascondi il menu laterale'} title={navHidden ? 'Mostra il menu' : 'Nascondi il menu'} aria-expanded={!navHidden} aria-controls="menu-laterale" onClick={toggleNav}>{navHidden ? <PanelLeftOpen size={19}/> : <PanelLeftClose size={19}/>}</button><button className="icon-button mobile-menu" aria-label={mobile ? "Chiudi navigazione" : "Apri navigazione"} aria-expanded={mobile} onClick={() => setMobile(!mobile)}><Menu size={20}/></button><div className="breadcrumb"><span>Stabilimento</span><ChevronRight size={14} aria-hidden="true"/><b>{viewNames[view]}</b></div><button className="topbar-search" onClick={() => setPalette(true)} aria-label="Cerca o vai a (Ctrl K)" aria-keyshortcuts="Control+K /"><Search size={16} aria-hidden="true"/><span>Cerca codice, lotto, cliente o azione…</span><kbd>Ctrl K</kbd></button><div className="topbar-right">{!trial && saveStatus.kind !== 'idle' && <span role="status" className={'chip ' + (saveStatus.kind === 'saved' ? 'green' : saveStatus.kind === 'saving' ? 'gray' : saveStatus.kind === 'failed' ? 'red' : 'amber')}>{saveStatus.kind === 'saving' && <RefreshCw size={13} className="spin"/>}{saveLabel[saveStatus.kind]}{saveStatus.kind === 'saved' && saveStatus.at ? ' alle ' + new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' }).format(saveStatus.at) : ''}</span>}{trial ? <span className="chip trial-chip"><FlaskConical size={13}/>Prova</span> : <span className={'chip connection-chip ' + (loaded && online ? 'green' : 'amber')}>{!online ? 'Offline' : loaded ? 'Archivio connesso' : 'Connessione…'}</span>}<button className="icon-button" aria-label="Aggiorna dati" onClick={() => { void reload(); }} disabled={busy}><RefreshCw size={17}/></button>{/* P8: «Cerca il lotto», tasto fisso in alto a destra in ogni pagina, solo a pedane accese (M8, revisione #89). */}{palletsOn(state) && <button type="button" className="button secondary small find-lot" onClick={() => setRecallOpen(true)} aria-haspopup="dialog"><Search size={16} aria-hidden="true"/><span>{PEDANE.findLot}</span></button>}</div></header>
 {redAlerts.length > 0 && <div className="flow-band" role="alert" aria-label="Avvisi urgenti"><TriangleAlert size={20} aria-hidden="true"/><ul>{redAlerts.slice(0, 3).map(a => <li key={a.key}><button type="button" onClick={() => openOrderOf(a.orderId)}><span className="flow-band-text"><span className="flow-band-title">{a.title}</span><span className="flow-band-detail">{a.detail}</span></span><span className="flow-band-go">Apri l’ordine<ChevronRight size={16} aria-hidden="true"/></span></button></li>)}</ul>{redAlerts.length > 3 && <button type="button" className="flow-band-more" onClick={() => go('overview')}>Altri {redAlerts.length - 3} in «Da fare adesso»</button>}</div>}
 {trial && <div className="trial-banner" role="region" aria-label="Modalità prova"><FlaskConical size={20} aria-hidden="true"/><p><span className="trial-banner-title">Modalità prova</span> Dati di esempio generati in questo browser con le stesse regole del gestionale. Nulla viene salvato nell’archivio vero.</p><div className="trial-banner-actions"><button className="button small secondary" onClick={resetTrial}><RotateCcw size={15}/>Ricomincia</button><button className="button small dark" onClick={exitTrial}><LogOut size={15}/>Esci dalla prova</button></div></div>}
 <main id="contenuto" key={view + (trial ? ':prova' : '')} className="page-content view-content" tabIndex={-1}><div className="page-heading"><div><h1>{view === 'overview' ? 'Oggi in stabilimento' : viewNames[view]}</h1><p>{headingNote[view]}</p></div><div className="page-actions">{view === 'overview' && <><button className="button secondary" disabled={disabled} onClick={() => open('receive')}><ArrowDownToLine size={16}/>Registra entrata</button>{can('order.create') && <button className="button secondary" disabled={disabled} onClick={() => open('order')}><Plus size={16}/>Nuovo ordine</button>}<button className="button primary" disabled={disabled} onClick={() => current ? go('production') : open('start')}><ScanLine size={16}/>{current ? 'Vai alla lavorazione' : 'Nuova lavorazione'}</button></>}{view === 'inventory' && tab === 'lots' && <>{can('inventory.import') && <button className="button secondary" disabled={disabled} onClick={() => { setError(''); setInventoryOpen(true); }}><FileSpreadsheet size={16}/>Inventario da Excel</button>}<button className="button secondary" onClick={() => words.length ? exportCSV(filteredLots, 'filtrate') : exportCSV()} disabled={!loaded}><Download size={16}/>{words.length ? `Esporta ${filteredLots.length} filtrate` : 'Esporta tutte le giacenze'}</button>{primary('Registra reso', 'return', Undo2)}{primary('Registra entrata', 'receive')}</>}{view === 'production' && !current && primary('Nuova lavorazione', 'start', ScanLine)}{view === 'loads' && !palletsOn(state) && <button className="button secondary" onClick={() => setRecallOpen(true)}><Search size={16}/>Richiamo di un lotto</button>}{view === 'orders' && can('order.create') && primary('Nuovo ordine', 'order')}</div></div>
 {!modal && pending && pendingInfo && trial && <div className="notice amber"><CircleAlert size={20}/><div><b>Un’operazione dell’archivio vero è da verificare</b><p>«{pendingInfo.label}», avviata {date(pendingInfo.at, true)}. Esci dalla prova per verificarla, ripeterla o scartarla: in prova non viene toccata.</p><div className="page-actions"><button className="button secondary small" onClick={exitTrial}><LogOut size={15}/>Esci dalla prova</button></div></div></div>}{!modal && pending && pendingInfo && !trial && <div className="notice amber"><CircleAlert size={20}/><div><b>Un’operazione è da verificare</b><p>«{pendingInfo.label}», avviata {date(pendingInfo.at, true)}. La risposta del server non è arrivata: potrebbe essere già salvata. Verifica prima di registrare altro; la ripetizione usa lo stesso identificativo e non crea doppioni.</p><div className="page-actions"><button className="button secondary small" disabled={busy || !online} onClick={() => checkPending(pendingInfo)}>Verifica sul server</button><button className="button primary small" disabled={busy || !loaded || !online} onClick={() => { if (retry.current) act(JSON.parse(retry.current.key) as Action, retry.current.label || 'Operazione verificata e salvata'); }}>Ripeti la stessa operazione</button><button className="button ghost small" disabled={busy || !online} onClick={() => abandonPending(pendingInfo)}>Scarta</button></div></div></div>}
 {!modal && error && <div role="alert" className="alert-error">{error} <button className="button small secondary" onClick={() => { void reload(); }}>Ricarica dati</button></div>}
 {outdated && !trial && <div className="notice amber" role="alert"><CircleAlert size={19}/><div><b>Pagina non aggiornata: ricarica (F5)</b><p>{PAGE_OUTDATED_TEXT}</p><div className="page-actions"><button className="button primary small" onClick={() => location.reload()}>Ricarica la pagina</button></div></div></div>}
 {!online && <div className="notice amber"><CircleAlert size={19}/><div><b>Connessione assente</b><p>I dati visualizzati possono non essere aggiornati. Le operazioni ripartiranno quando torna la connessione.</p></div></div>}
 {view === 'overview' && <>
 <div className="kpi-strip">
  <button className="kpi" onClick={() => { go('inventory'); setTab('lots'); }}><span className="kpi-label"><Package aria-hidden="true"/>Articoli disponibili</span><span className="kpi-value">{loaded ? <>{n(availableProducts)}<small>su {n(state.products.length)}</small></> : '—'}</span><span className="kpi-note">con merce prenotabile adesso</span></button>
  <button className="kpi" onClick={() => go('orders')}><span className="kpi-label"><ClipboardList aria-hidden="true"/>Ordini aperti</span><span className="kpi-value">{loaded ? n(openOrders.length) : '—'}</span><span className="kpi-note">{n(dueSoon)} in consegna entro domani</span></button>
  <button className="kpi" onClick={() => { go('production'); setTimeout(() => document.getElementById('produzione-del-giorno')?.scrollIntoView({ block: 'start' }), 120); }}><span className="kpi-label"><Factory aria-hidden="true"/>Cartoni letti oggi</span><span className="kpi-value">{loaded ? n(cartonsToday) : '—'}</span><span className="kpi-note">{plural(producedToday.length, 'lavorazione', 'lavorazioni')}, carico alla chiusura {state.settings?.autoLoad === false ? 'disattivato' : 'attivo'}</span></button>
  <button className={'kpi ' + (expiredCount ? 'alert' : near.length + lows.length ? 'attention' : '')} onClick={() => { go('inventory'); setTab('lots'); }}><span className="kpi-label"><CircleAlert aria-hidden="true"/>Da controllare</span><span className="kpi-value">{loaded ? n(expiredCount + near.length + lows.length) : '—'}</span><span className="kpi-note">{plural(expiredCount, 'scaduto', 'scaduti')}, {n(Math.max(0, near.length - expiredCount))} in scadenza, {n(lows.length)} sotto scorta</span></button>
 </div>
 <div className="overview-grid">
  <section className="panel" aria-labelledby="queue-title"><div className="panel-head"><div><h2 id="queue-title">Da fare adesso</h2><p>In ordine di urgenza. Ogni riga apre l’operazione.</p></div>{queue.length > 0 && <span className="chip gray plain">{queue.length}</span>}</div>
   {!loaded ? <p className="panel-body" role="status">Caricamento dei dati…</p> : queue.length ? <ul className="queue">{queue.slice(0, 9).map(q => <li key={q.key} className={'queue-item ' + q.tone}><span className="queue-icon"><q.icon aria-hidden="true"/></span><span className="queue-text"><b>{q.title}</b><small>{q.detail}</small></span>{(!q.needs || can(q.needs)) ? <button className="button secondary small" disabled={disabled} onClick={() => q.run?.()}>{q.action}</button> : <span className="form-help">Per l’amministrazione</span>}</li>)}</ul> : <div className="queue-done"><CheckCircle2 size={22} aria-hidden="true"/><div><b>Nessuna attività in sospeso</b><p className="form-help">Scadenze, scorte e ordini sono in regola. Le nuove segnalazioni compariranno qui.</p></div></div>}
   {queue.length > 9 && <p className="form-help" style={{ padding: '0 18px 14px' }}>Altre {queue.length - 9} segnalazioni in Magazzino e Ordini.</p>}
   {loaded && !state.products.length && <div className="panel-body step-list" style={{ borderTop: '1px solid var(--line)' }}>{[{ title: 'Inserisci gli articoli', text: 'Codice, unità e pezzi per cartone, oppure importa il file Excel', done: state.products.length > 0, type: 'product' }, { title: 'Registra le scorte iniziali', text: 'Quantità reali, lotti e ubicazioni', done: state.lots.length > 0, type: 'receive' }, { title: 'Registra il primo ordine', text: 'Destinazione e merce da preparare', done: state.orders.length > 0, type: 'order' }].map((s, i) => <button className="step-row" key={s.title} disabled={disabled} onClick={() => open(s.type)}><span className={'step-number ' + (s.done ? 'done' : '')}>{s.done ? <Check size={15}/> : i + 1}</span><span><b>{s.title}</b><small>{s.text}</small></span><ChevronRight size={16}/></button>)}</div>}
  </section>
  <div className="stack">
   <section className={'line-card ' + (current ? 'running' : 'idle')} aria-labelledby="line-title"><div className="split"><h2 id="line-title">Linea 1</h2><span className="line-state">{current ? (current.source === 'device' ? 'In lavorazione, fotocellule' : 'In lavorazione') : 'Ferma'}</span></div>
    {current ? <><p className="line-product">{current.productName}</p><div className="line-meta"><span>Codice {current.productCode}</span><span>Lotto {current.lotCode}</span><span>Dalle {time(current.startedAt)}</span></div><div className="line-count">{current.source === 'device' ? '—' : n(current.cartons)}<small>{current.source === 'device' ? 'conteggio dal ponte' : 'cartoni'}</small></div><small>Operatore: {current.operator}</small><button className="button" disabled={!loaded} onClick={() => go('production')}><Factory size={16}/>Apri la postazione</button></> : <><p className="line-product">Nessuna lavorazione aperta</p><div className="line-steps"><span>1. Identifica l’articolo</span><span>2. Conta i cartoni</span><span>3. Chiudi e salva</span></div><button className="button" disabled={disabled} onClick={() => open('start')}><ScanLine size={16}/>Nuova lavorazione</button></>}
    <p className="form-help">Oggi {n(cartonsToday)} cartoni letti in {producedToday.length} {producedToday.length === 1 ? 'lavorazione' : 'lavorazioni'}.</p></section>
   <section className="panel"><div className="panel-head"><h2>Attività recenti</h2><button className="section-link" onClick={() => go('history')}>Tutto lo storico<ArrowRight size={15}/></button></div><div className="panel-body">{recentAudit.length ? <div className="timeline">{recentAudit.filter(a => !isAuditContinuation(a)).slice(0, 5).map(a => <div className="timeline-item" key={a.id}><span className="timeline-dot"/><div><b>{a.detail.length > 220 ? `${safeSlice(a.detail, 220).trimEnd()}…` : a.detail}</b><small>{date(a.at, true)}</small></div></div>)}</div> : <p className="muted">Le nuove operazioni compariranno qui dopo il salvataggio.</p>}</div></section>
  </div>
 </div>
 </>}
 {view === 'inventory' && <>
 <PedaneMagazzino state={state} today={today} onAction={can('pallet.close') ? act : undefined} disabled={disabled}><PedaneCoda state={state} canPrint={can('pallet.printed')} canBlank={can('pallet.blank')} disabled={disabled} trial={Boolean(trial)} onAction={act}/></PedaneMagazzino>
 <div className="toolbar inventory-tabs"><div className="tabs" role="tablist" aria-label="Viste magazzino"><button role="tab" aria-selected={tab === 'catalog'} className={'tab ' + (tab === 'catalog' ? 'active' : '')} onClick={() => setTab('catalog')}>Prodotti <span>{state.products.length}</span></button><button role="tab" aria-selected={tab === 'lots'} className={'tab ' + (tab === 'lots' ? 'active' : '')} onClick={() => setTab('lots')}>Giacenze e lotti <span>{state.lots.length}</span></button></div>{tab === 'lots' && <label className="search-field"><Search size={17}/><input aria-label="Cerca in magazzino" placeholder="Codice, lotto o descrizione…" value={search} onChange={e => setSearch(e.target.value)}/></label>}</div>
 {tab === 'lots' && <div className="lot-filters"><div className="tabs" role="group" aria-label="Vista della giacenza">{([['product', 'Per prodotto'], ['lot', 'Per lotto']] as const).map(([k, label]) => <button key={k} type="button" className={'tab ' + (stockView === k ? 'active' : '')} aria-pressed={stockView === k} onClick={() => setStockView(k)}>{label}</button>)}</div><div className="tabs" role="group" aria-label="Filtra lotti per stato">{([['all', 'Tutti'], ['available', 'Disponibili'], ['soon', 'In scadenza'], ['expired', 'Scaduti'], ['blocked', 'Bloccati']] as const).map(([k, label]) => <button key={k} type="button" className={'tab ' + (lotFilter === k ? 'active' : '')} aria-pressed={lotFilter === k} onClick={() => setLotFilter(k)}>{label}<span>{lotCounts[k]}</span></button>)}</div><label className="field inline-field"><span>Area</span><select value={areaFilter} onChange={e => setAreaFilter(e.target.value)}><option value="">Tutte le aree</option>{areas.map(a => <option key={a} value={a}>{a}</option>)}</select></label><span className="form-help">{stockView === 'product' ? 'Totale per prodotto: clic per vedere i lotti, in ordine di scadenza. Gli ordini usano prima quelli che scadono prima.' : 'Ordinati per scadenza: in alto il lotto da usare per primo.'}</span></div>}
 {tab === 'catalog' ? <CatalogPanel canEdit={can('product.add')} focusRequest={catalogFocus} onFocusHandled={clearCatalogFocus} state={state} busy={busy} disabled={disabled} onAction={act} onReceive={id => open('receive', id)} createRequested={createRequested} onCreateRequestHandled={() => setCreateRequested(false)} saveError={error} onClearError={() => setError('')}/> : <><div className="panel">{filteredLots.length && stockView === 'product' ? <StockByProduct lots={filteredLots} areaLots={areaLots} filtered={lotFilter !== 'all' || words.length > 0} product={product} lotInfo={id => index.lot(id)} today={today} late={lateInCell(state, today)}/> : filteredLots.length ? <div className="table-wrap"><table className="data-table lots-table"><caption className="sr-only">Giacenze per lotto e ubicazione</caption><thead><tr><th>Articolo / lotto</th><th>Ubicazione</th><th>Scadenza</th><th className="num">Presenti</th><th className="num">Prenotati</th><th className="num">Bloccati</th><th className="num">Disponibili</th><th><span className="sr-only">Operazioni</span></th></tr></thead><tbody>{filteredLots.map(l => { const p = product(l.productId); const info = index.lot(l.id); const expired = info.expired; const soon = !expired && l.expiry && l.expiry <= addDays(today, 7); return <tr key={l.id}><td><div className="product-cell"><span className="product-icon"><Box size={16} aria-hidden="true"/></span><div><b>{p?.name}</b><span className="cell-sub">{p?.code}, lotto {l.code}{l.returnRef ? `, reso in quarantena (${l.returnRef})` : ''}</span></div></div></td><td data-label="Ubicazione">{l.area}</td><td data-label="Scadenza">{l.expiry ? <span className={'row-flag ' + (expired ? 'stop' : soon ? 'warn' : 'ok')}>{date(l.expiry)}{expired ? ', scaduto' : soon ? ', in scadenza' : ''}</span> : <span className="row-flag">Non prevista</span>}</td><td className="num" data-label="Presenti"><span>{n(l.quantity)} <small>{p?.unit}</small></span></td><td className="num" data-label="Prenotati">{n(info.reserved)}</td><td className="num" data-label="Bloccati">{l.blocked ? <span className="row-flag warn">{n(l.blocked)}</span> : 0}</td><td className="num" data-label="Disponibili">{n(info.available)}</td><td><div className="page-actions lot-actions"><button className="button ghost small" disabled={disabled} onClick={() => open('transfer', l.id)}>{l.returnRef ? 'Esito o metti da parte' : 'Sposta'}</button>{can('lot.block') && !l.returnRef && <button className="button ghost small" disabled={disabled} onClick={() => open('block', l.id)}>Blocco</button>}{isAdmin && <details className="row-menu"><summary className="button ghost small" aria-label={`Altre operazioni sul lotto ${l.code}`}><MoreHorizontal size={16}/>Altro</summary><div><button disabled={disabled} onClick={e => { (e.currentTarget.closest('details') as HTMLDetailsElement).open = false; open('scrap', l.id); }}><Ban/>Scarto</button>{!l.returnRef && <><button disabled={disabled} onClick={e => { (e.currentTarget.closest('details') as HTMLDetailsElement).open = false; open('consume', l.id); }}><PackageMinus/>Consumo</button><button disabled={disabled} onClick={e => { (e.currentTarget.closest('details') as HTMLDetailsElement).open = false; open('adjust', l.id); }}><Save/>Rettifica</button></>}</div></details>}</div></td></tr>; })}</tbody><tfoot><tr><td colSpan={8}>{filteredLots.length} {filteredLots.length === 1 ? 'lotto' : 'lotti'}{words.length || lotFilter !== 'all' || areaFilter ? ' con i filtri scelti' : ''}. Le quantità di articoli diversi non si sommano: i totali sono nella scheda di ogni prodotto.</td></tr></tfoot></table></div> : <Empty title={search ? 'Nessun risultato' : 'Il magazzino inizia dal primo conteggio'}>Registra solo la merce effettivamente presente, con lotto e ubicazione.{!search && <button className="section-link" disabled={disabled} onClick={() => open(state.products.length ? 'receive' : 'product')}>{state.products.length ? 'Registra un’entrata' : 'Inserisci il primo articolo'}<ArrowRight size={15}/></button>}</Empty>}</div><p className="footer-note">Disponibile = presente − bloccato − prenotato. I lotti scaduti non sono prenotabili. Quantità espresse nell’unità dell’articolo. I lotti esauriti da oltre il giorno di chiusura sono in archivio ({n(archiveCounts.lot || 0)}).</p></>}
 </>}

 {view === 'production' && <><PedaneNate state={state} today={today} canPrint={can('pallet.printed')} disabled={disabled} trial={Boolean(trial)} onAction={act}/>{state.settings?.autoLoad !== false && !loadArea && <div className="notice amber"><TriangleAlert size={21}/><div><b>Scegli l’area di carico</b><p>Le lavorazioni chiuse non entrano in magazzino finché l’amministrazione non sceglie l’area di carico.</p>{isAdmin && <div className="page-actions"><button className="button secondary small" onClick={() => go('settings')}>Apri Configurazione</button></div>}</div></div>}{trial ? <div className="notice trial-notice"><FlaskConical size={21}/><div><b>Prova della linea</b><p>Avvia una lavorazione e il contatore simulato: aggiunge un cartone al secondo, come farebbero le fotocellule, e registra una lettura ogni {SIM_BATCH} cartoni. La chiusura salva la lavorazione nello storico e carica in magazzino i cartoni buoni, come nel gestionale vero.</p></div></div> : devicesOn ? <DeviceStatusNotice devices={devices} now={now} session={current}/> : <div className="notice amber"><Cable size={21}/><div><b>Produzione in modalità manuale</b><p>Le fotocellule non sono collegate. Registra i cartoni contati. {loadNote}</p></div></div>}<div className="overview-grid"><section className="panel"><div className="panel-head"><h2>Postazione, linea 1</h2><span className={'chip ' + (current ? 'green' : 'gray')}>{current ? 'Lavorazione aperta' : 'In attesa'}</span></div>{current ? <div className="panel-body"><div className="station-head"><div><span className="station-code">Codice {current.productCode}</span><p className="station-name">{current.productName}</p></div><span className="chip blue">{current.source === 'device' ? 'Fotocellule' : 'Conteggio manuale'}</span></div><dl className="station-facts"><div><dt>Lotto</dt><dd>{current.lotCode}</dd></div><div><dt>Scadenza</dt><dd>{current.expiry.split('-').reverse().join('/')}</dd></div><div><dt>Operatore</dt><dd>{current.operator}</dd></div><div><dt>IDENT.</dt><dd>{current.ident ?? '—'}{can('production.ident') && <button className="button" type="button" disabled={disabled} onClick={() => open('ident', current.id)}>Cambia</button>}</dd></div><div><dt>Avviata</dt><dd>{date(current.startedAt, true)}</dd></div></dl><div className="counter-number">{current.source === 'device' ? (() => { const v = liveView(liveCount.live, liveCount.serverTime, current.id); return <>{v.cartons == null ? '—' : n(v.cartons)} <small>cartoni letti dalle fotocellule</small><span className={'live-pill' + (v.state === 'live' ? '' : ' off')}>{v.state === 'live' && <span className="live-dot"/>}{liveMessage(v)}</span></>; })() : <>{n(current.cartons + (trial ? simShown : 0))} <small>cartoni</small>{trial && simulating && <span className="live-pill"><span className="live-dot"/>contatore simulato{simShown ? ` · ${simShown} in lettura` : ''}</span>}</>}</div><p className="form-help">{n(current.cartons * current.unitsPerBox)} {current.unit || 'unità'} registrate, {current.unitsPerBox} per cartone (confezionamento salvato all’avvio){(() => { const hours = (now - Date.parse(current.startedAt)) / 3_600_000; const done = current.cartons + (trial ? simShown : 0); return hours >= 0.05 && done > 0 ? <> · <Gauge size={14} aria-hidden="true"/> ritmo medio {n(Math.round(done / hours))} cartoni/ora</> : null; })()}</p><div className="counter-controls">{trial && current.source !== 'device' && <button className={'button ' + (simulating ? 'dark' : 'secondary')} onClick={simulating ? stopSim : () => setSimulating(true)}>{simulating ? <><Pause size={17}/>Ferma contatore</> : <><Play size={17}/>Avvia contatore simulato</>}</button>}{current.source !== 'device' && <button className="button secondary" disabled={disabled} onClick={() => open('count', current.id)}><Plus size={17}/>Aggiungi cartoni</button>}<button className="button primary" disabled={disabled} onClick={() => open('close', current.id)}><Save size={17}/>Chiudi / salva lavorazione</button></div><p className="form-help">Una sola lavorazione aperta per volta. {loadNote}</p></div> : <Empty icon={ScanLine} title="Scegli l’articolo da produrre">Leggi il codice con un lettore o con la fotocamera supportata. Controlla il prodotto prima di avviare.<button className="button primary" disabled={disabled} onClick={() => open('start')}><ScanLine size={17}/>Identifica articolo</button></Empty>}</section>{current && product(current.productId) ? <section className="panel"><div className="panel-head"><h2>Etichetta della lavorazione</h2><span className="chip gray">Lotto {current.lotCode}</span></div><div className="panel-body"><LabelPreview product={{ ...product(current.productId)!, piecesPerCarton: current.piecesPerCarton ?? product(current.productId)!.piecesPerCarton, pieceWeightG: current.pieceWeightG ?? product(current.productId)!.pieceWeightG }} lotCode={current.lotCode} expiry={current.expiry} ident={current.ident} settings={state.settings}/></div></section> : <section className="panel"><div className="panel-head"><h2>Il flusso di produzione</h2></div><div className="panel-body step-list">{[['Identifica', 'Scansiona il codice e conferma i dati.'], ['Registra', 'Ogni conteggio appartiene al suo articolo.'], ['Chiudi e salva', 'Carica i cartoni buoni in magazzino e conserva lo storico; la nuova lavorazione riparte da zero.']].map(([a, b], i) => <div className="step-row" key={a}><span className="step-number">{i + 1}</span><span><b>{a}</b><small>{b}</small></span></div>)}</div></section>}</div><OrderDemand rows={demand} today={today} loaded={Boolean(trial) || loaded} onOpenOrder={orderId => { go('orders'); setOrderFilter('open'); setSearch(orderId.slice(0, 8)); }}/><ProductionDay sessions={state.sessions} today={today} archivedCount={archiveCounts.session || 0} onExport={DownloadFile} onCorrect={can('production.adjust') && !disabled ? correct : undefined}/><CorrectionsPanel sessions={state.sessions} onCorrect={can('production.adjust') && !disabled ? correct : undefined}/>
 <ProductionSummaryPanel sessions={state.sessions} today={today} archivedCount={archiveCounts.session || 0} onExport={DownloadFile}/>
 <section className="panel" style={{ marginTop: 16 }}><div className="panel-head"><h2>Lavorazioni salvate</h2><span className="chip gray">{state.sessions.filter(s => s.status === 'closed').length} negli ultimi 30 giorni</span></div>{state.sessions.some(s => s.status === 'closed') ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Articolo</th><th>Lotto</th><th>Operatore</th><th>Giorno / orari</th><th>Cartoni letti</th><th>Scarti</th><th>Unità</th><th>Origine</th></tr></thead><tbody>{[...state.sessions].reverse().filter(s => s.status === 'closed').map(s => <tr key={s.id}><td><b>{s.productName}</b><span className="cell-sub">{s.productCode}</span></td><td>{s.lotCode}</td><td>{s.operator}</td><td>{date(s.day)}<small className="cell-sub">{date(s.startedAt, true)} → {s.closedAt ? date(s.closedAt, true) : '—'}</small></td><td>{n(s.cartons)}</td><td>{n(s.scrapCartons || 0)}</td><td>{n(s.cartons * s.unitsPerBox)} {s.unit || ''}</td><td>{s.closedBy === 'device' ? 'Ponte' : s.closedBy === 'manual-override' ? 'Chiusura manuale (ponte)' : 'Manuale'}{s.device?.anomalies.length ? <small className="cell-sub">Da verificare: {s.device.anomalies.join(', ')}</small> : null}{s.closeNote && <small className="cell-sub">{s.closeNote}</small>}</td></tr>)}</tbody></table></div> : <div className="panel-body"><p className="muted">Le lavorazioni chiuse appariranno qui. Chiudere non cancella mai lo storico.</p></div>}</section></>}
 {view === 'orders' && <OrdersPanel carryovers={isAdmin ? <CarryoversPanel state={state} today={today} disabled={disabled} onAction={act}/> : undefined} orders={state.orders} lots={id => lotsById.get(id)} {...orderProps} filter={orderFilter as OrderFilter} onFilter={setOrderFilter} search={search} onSearch={setSearch} onNew={can('order.create') ? () => open('order') : undefined} onPrintDue={printDueSheets} onPrintLoads={() => printCarichi({ kind: 'carico', day: today, withVehicleSheets: true, withPlacards: false })} onPrintPlacards={() => printCarichi({ kind: 'cartelli', day: today })} printDueDisabled={!loaded} onTs={can('ts.send') ? orderIds => { setError(''); setTsOpen({ orderIds }); } : undefined} archived={(orderFilter === 'closed' || orderFilter === 'all') && (archiveCounts.order || 0) > 0 ? <ArchivedOrders search={search} count={archiveCounts.order || 0} renderOrder={orderCard} hotOrderIds={new Set(state.orders.map(o => o.id))} refreshKey={version}/> : null}/>}
 {view === 'customers' && <CustomersPanel state={state} canEdit={can('customer.add')} focusRequest={customerFocus} onFocusHandled={clearCustomerFocus} busy={busy} disabled={disabled} saveError={error} pending={!trial && Boolean(pendingInfo)} onClearError={() => setError('')} onAction={act} onImport={can('customer.import') ? () => setCustomerImportOpen(true) : undefined} onDialogChange={onCustomerDialog}/>}
 {view === 'loads' && <LoadsPanel state={state} today={today} day={loadsDay || today} onDay={setLoadsDay} can={can} isAdmin={isAdmin} disabled={disabled} busy={busy} trial={Boolean(trial)} version={version} onAction={act} onOpen={(type, id) => open(type, id)} onPrint={printCarichi} onTs={orderIds => { setError(''); setTsOpen({ orderIds }); }} onGoOrders={customer => { go('orders'); setOrderFilter('all'); setSearch(customer); }} onCalendar={() => { setCalendarPick(p => ({ anchor: loadsDay || today, mode: p?.mode ?? (window.matchMedia?.('(max-width: 639px)').matches ? 'list' : 'month') })); go('calendar'); }} superseded={id => orderProps.superseded(id)} onDirty={setLoadsDirty} onHeading={setLoadsDraftHeading} onNotice={setToast}/>}
 {view === 'calendar' && <CalendarPanel state={state} today={today} can={can} disabled={disabled} busy={busy} trial={Boolean(trial)} error={error} onClearError={() => setError('')} onAction={act} pick={calendarPick} onPick={setCalendarPick} onOpenOrder={customer => { go('orders'); setOrderFilter('all'); setSearch(customer); }}/>}
 {view === 'magazzino-vivo' && (trial ? <section className="panel"><div className="panel-body"><p>Nella modalità prova Magazzino dal vivo non legge la cella: esci dalla prova.</p></div></section> : <MagazzinoVivo state={state} today={today} version={version} onReload={() => reload({ light: true })} onOpenOrder={openOrderOf} onConfirm={id => open('prepare', id)} onMagazzino={() => go('inventory')}/>)}
 {view === 'history' && <HistoryPanel recent={recentAudit} total={archiveCounts.audit || 0} today={today} local={trial?.audit} onExport={() => DownloadFile((trial ? 'prima-colazione-PROVA-stato-' : 'prima-colazione-stato-operativo-') + today + '.json', JSON.stringify({ exportedAt: new Date().toISOString(), version: trial ? null : version, ...(trial ? { prova: 'Dati di esempio della modalità prova: non sono registrazioni reali.' } : {}), note: 'Esportazione dello stato operativo (non è un backup completo: usa Configurazione → Backup).', state }, null, 2), 'application/json')} loaded={loaded}/>}
 {view === 'settings' && <><section className={'panel trial-card' + (trial ? ' on' : '')}><div className="panel-body split"><div className="trial-card-text"><span className="quick-icon"><FlaskConical size={22}/></span><div><h2>Modalità prova</h2><p className="muted">Simula una settimana di produzione, magazzino, ordini e storico con dati di esempio. Funziona solo in questo browser: l’archivio vero, i dispositivi e i backup non vengono toccati.</p></div></div><div className="page-actions">{trial ? <><button className="button secondary" onClick={resetTrial}><RotateCcw size={16}/>Ricomincia</button><button className="button dark" onClick={exitTrial}><LogOut size={16}/>Esci dalla prova</button></> : <button className="button primary" onClick={startTrial}><FlaskConical size={16}/>Attiva la modalità prova</button>}</div></div></section><ProductionSettings key={JSON.stringify({ ...(state.settings ?? {}), labelPrint: undefined }) + (trial ? 'p' : '')} state={state} canEdit={isAdmin} disabled={disabled} bridge={liveCount.live && liveCount.serverTime && Date.parse(liveCount.serverTime) - Date.parse(liveCount.live.lastSeenAt) < 120_000 ? { version: liveCount.live.bridgeVersion ?? null, printerMode: liveCount.live.printer?.mode ?? null } : null} serverTime={trial ? null : liveCount.serverTime} onSave={settings => act({ type: 'settings.update', settings }, 'Impostazioni di produzione salvate')} onLabelPrint={setLabelPrint} switchOnPending={!trial && pendingInfo?.key === LABEL_PRINT_ON_KEY}/><CarichiSettings state={state} today={today} canEdit={can('carichi.update')} canPallets={can('pallet.config')} askPallets={askPallets} disabled={disabled} busy={busy} trial={Boolean(trial)} stateBytes={trial ? null : stateBytes} saveError={error} onClearError={() => setError('')} onAction={act}/>{can('customer.import') && <section className="panel" style={{ margin: '0 0 24px' }} aria-labelledby="customers-import-title"><div className="panel-head"><div><h2 id="customers-import-title">Anagrafica clienti</h2><p>Import da CSV o Excel con anteprima: nuovi, aggiornati per codice, già uguali ed errori. Non cancella e non disattiva mai nessun cliente. In anagrafica: {plural((state.customers ?? []).length, 'cliente', 'clienti')}.{trial ? ' In modalità prova l’import non è disponibile (si scarica solo il modello): esci dalla prova per importare i clienti veri.' : ''}</p></div><div className="page-actions"><button className="button secondary small" disabled={disabled} onClick={() => { setError(''); setCustomerImportOpen(true); }}><FileSpreadsheet size={15}/>Importa clienti</button><button className="button secondary small" onClick={() => go('customers')}><Users size={15}/>Apri Clienti</button></div></div></section>}<LabelCatalog state={state} canEdit={isAdmin && !trial} trial={Boolean(trial)} disabled={disabled} onImport={labels => act({ type: 'labels.import', labels }, 'Catalogo etichette importato')}/><section className="panel" style={{ margin: '0 0 24px' }} aria-labelledby="line-app-title"><div className="panel-head"><div><h2 id="line-app-title">App Linea per l’iPad</h2><p>Avvio della produzione con l’etichetta scelta dalle cartelle, dal file .nlbl o con il codice, contatore grande e chiusura con carico. Usa lo stesso archivio e lo stesso accesso.</p></div><a className="button secondary small" href="/linea"><Tablet size={15}/>Apri l’app</a></div><div className="panel-body"><ol className="install-steps"><li>Sull’iPad apri <b>Safari</b> e vai su questo indirizzo, aggiungendo <b>/linea</b> alla fine.</li><li>Entra con la Gmail dello stabilimento e il codice via email.</li><li>Tocca <b>Condividi</b> (il quadrato con la freccia) → <b>Aggiungi alla schermata Home</b> → <b>Aggiungi</b>.</li><li>Apri l’icona <b>Linea</b>: parte a schermo intero.</li></ol><p className="form-help">Dal 28/11/2026 niente fotocamera. Del file .nlbl l’iPad calcola solo l’impronta: il file non viene inviato a servizi esterni né salvato.</p></div></section><div className="integration-grid">{[{ title: 'Archivio del gestionale', icon: ShieldCheck, status: loaded ? 'Connesso' : 'Non raggiungibile', ready: loaded, text: 'Catalogo, giacenze, ordini e lavorazioni vengono salvati sul server. Accesso riservato al proprietario.' }, { title: 'Conta-cartoni / Siemens LOGO!', icon: Cable, status: devicesOn ? 'Ponte collegato · collaudo in corso' : 'Da collegare', ready: false, text: 'Il ponte sul PC della linea legge il LOGO! e chiude la lavorazione dal pulsante. Alla chiusura i cartoni buoni entrano in magazzino se il carico è attivo in Configurazione. Collaudo in corso: confronta ogni chiusura con il conteggio a mano.' }, { title: 'TeamSystem', icon: FileText, status: 'Da verificare', ready: false, text: 'La contabilità rimane nel gestionale esistente. Qui puoi associare il riferimento di un documento a una consegna.' }, { title: 'Etichettatrice e ricette', icon: ScanLine, status: 'Da verificare', ready: false, text: 'Macchina, formato dei codici e ricette devono essere verificati prima di attivare automatismi.' }].map(c => <section className="panel integration-card" key={c.title}><div className="split"><span className="quick-icon"><c.icon size={24}/></span><span className={'chip ' + (c.ready ? 'green' : 'amber')}>{c.status}</span></div><h2>{c.title}</h2><p className="muted">{c.text}</p></section>)}</div>{trial ? <div className="notice trial-notice" style={{ marginTop: 16 }}><FlaskConical size={20}/><div><b>Dispositivi e backup</b><p>Durante la prova restano quelli dell’archivio vero e non sono mostrati qui. Esci dalla prova per gestirli.</p></div></div> : <>{canUse(role, 'devices') && <DevicesPanel devices={devices} onChange={loadDevices} now={now}/>}<LogoPreparationPanel/>{canUse(role, 'backup') ? <BackupPanel emptyArchive={loaded && version === 0} onRestored={reload}/> : <div className="notice blue" style={{ marginTop: 16 }}><ShieldCheck size={20}/><div><b>Accesso del laboratorio</b><p>Dispositivi del conta-cartoni, backup, catalogo, nuovi ordini, blocchi, rettifiche e scarti sono gestiti dall’amministrazione.</p></div></div>}</>}<section className="panel" style={{ marginTop: 24 }}><div className="panel-head"><h2>Le regole condivise</h2></div><div className="panel-body form-grid"><div><h3>Un catalogo unico</h3><p className="muted">Codici univoci e confezionamento dichiarato. Fino a tre aree interne; i nomi si definiscono registrando le entrate.</p></div><div><h3>Dati e codice separati</h3><p className="muted">Il codice del progetto è trasferibile. Scorte, ordini e operatori restano nell’archivio riservato e non vanno pubblicati su GitHub.</p></div><div><h3>Accesso attuale</h3><p className="muted">Prima versione riservata al proprietario. Inviti e ruoli distinti per gli operatori devono ancora essere configurati.</p></div><div><h3>Esportazioni e backup</h3><p className="muted">Le esportazioni (giacenze CSV, stato JSON) servono per consultare i dati. Il backup completo qui sopra comprende anche storico, archivio e ricevute ed è l’unico da usare per un ripristino.</p><button className="section-link" onClick={() => go('history')}>Apri lo storico<ArrowRight size={15}/></button></div></div></section></>}
 <footer className="page-footer"><span>Prima Colazione, stabilimento</span><span>Premi <kbd>Ctrl K</kbd> per cercare o aprire un’operazione</span></footer>
 </main></div>
 {customerImportOpen && can('customer.import') && <CustomerImport state={state} busy={busy} disabled={disabled} trial={Boolean(trial)} saveError={error} onClearError={() => setError('')} onAction={act} onClose={() => setCustomerImportOpen(false)}/>}
 {inventoryOpen && can('inventory.import') && <InventoryImport state={state} busy={busy} disabled={disabled} trial={Boolean(trial)} saveError={error} pending={!trial && Boolean(pendingInfo?.key.startsWith('{"type":"inventory.import"'))} onClearError={() => setError('')} onAction={act} onClose={() => setInventoryOpen(false)}/>}
 {recallOpen && <LotRecallDialog state={state} today={today} trial={Boolean(trial)} pallets={palletsOn(state)} onClose={() => setRecallOpen(false)}/>}
 {palletsOrderId && state.orders.some(o => o.id === palletsOrderId) && <OrderPalletsDialog state={state} order={state.orders.find(o => o.id === palletsOrderId)!} today={today} busy={busy} disabled={disabled} error={error} onAction={act} onClose={() => { setPalletsOrderId(null); setError(''); }}/>}
 <CommandPalette onRecall={palletsOn(state) ? undefined : () => setRecallOpen(true)} open={palette} onClose={() => setPalette(false)} state={state} canAct={!disabled} allowed={a => can(({ receive: 'lot.receive', return: 'lot.return', order: 'order.create', start: 'production.start', product: 'product.add' } as const)[a])} onNavigate={paletteNavigate} onAction={paletteAction} onProduct={code => { go('inventory'); setTab('catalog'); setCatalogFocus({ code, nonce: Date.now() }); }} onLot={code => { go('inventory'); setTab('lots'); setSearch(code); }} onOrder={customer => { go('orders'); setOrderFilter('all'); setSearch(customer); }} trial={Boolean(trial)} onTrial={trial ? exitTrial : startTrial} navHidden={navHidden} onToggleNav={toggleNav}/>
 {toast && <div role="status" aria-live="polite" className="toast"><CheckCircle2 size={19}/>{toast}</div>}
 <ReturnSignPrint job={signJob} onDone={signDone}/>
 {isAdmin && <NotLeftHost state={state} today={today} trial={Boolean(trial)} busy={busy} disabled={disabled} error={error} onAction={act} onClearError={() => setError('')}/>}
 {tsOpen && <TsDialog state={state} today={today} trial={Boolean(trial)} isAdmin={isAdmin} request={tsOpen} busy={busy} disabled={disabled} error={error} onAction={act} onClose={() => { setTsOpen(null); setError(''); }} onOpenOrder={orderId => { setTsOpen(null); setError(''); go('orders'); setOrderFilter('all'); setSearch(orderId.slice(0, 8)); }} onFix={dove => { setTsOpen(null); openFix(dove); }} canFix={canFix}/>}
 {question && <div className="ask-backdrop" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); answerQuestion(false); } }}><div className="ask-box" role="alertdialog" aria-modal="true" aria-labelledby="ask-text"><p id="ask-text">{question.text}</p><div className="page-actions"><button type="button" className="button primary" autoFocus onClick={() => answerQuestion(true)}>{question.yes}</button><button type="button" className="button secondary" onClick={() => answerQuestion(false)}>{question.no}</button></div></div></div>}
 {modal && <div className="modal-backdrop" onClick={e => { if (e.target === e.currentTarget && !busy)
            setModal(null); }}><section ref={dialog} className={'modal' + (modal.type === 'dispatch' ? ' modal-wide' : '')} role="dialog" aria-modal="true" aria-labelledby="modal-title" onKeyDown={e => { if (e.key === 'Escape' && !busy)
            setModal(null); }}><header><div><h2 id="modal-title">{(selectedCustomer && { epalrese: `EPAL rese – ${selectedCustomer.name}`, epaladjust: `Saldo e rettifiche EPAL – ${selectedCustomer.name}` }[modal.type as 'epalrese']) || (selectedOrder && { tsissue: 'Documento emesso in TeamSystem', docfix: 'Correggi il documento', swaplot: `Lotto preso diverso – Uscita ${exitOf(selectedOrder)}`, fixlot: 'Lotto partito diverso', palletsfix: 'Correggi le pedane', failed: 'Consegna non riuscita', custref: 'Riferimento dell’ordine del cliente', prepare: `Conferma del carico – Uscita ${exitOf(selectedOrder)}`, brokenscrap: 'Scarto del cartone rotto', dispatch: `Registra la partenza – Uscita ${exitOf(selectedOrder)}`, unprepare: modal.mode === 'correzione' ? `Correggi la conferma – Uscita ${exitOf(selectedOrder)}` : `Annulla pronto – Uscita ${exitOf(selectedOrder)}`, cancel: selectedOrder.status === 'prepared' ? `Annulla tutto, anche la pedana pronta (uscita ${exitOf(selectedOrder)})` : selectedOrder.status === 'partial' ? 'Annulla il residuo' : 'Annulla l’ordine' }[modal.type as 'prepare']) || ({ product: 'Nuovo articolo', receive: 'Registra un’entrata', order: 'Nuovo ordine', start: 'Nuova lavorazione', ident: 'Cambia IDENT.', count: 'Aggiungi cartoni', close: 'Chiudi / salva lavorazione', block: 'Quantità bloccata', transfer: selectedLot?.returnRef ? 'Reso in quarantena: esito o metti da parte' : 'Sposta in un’altra area', returndoc: `Esito del reso: ${returnDocText(modal.id ?? '')}`, adjust: 'Rettifica motivata', dispatch: 'Registra la partenza', document: 'Collega un documento', cancel: 'Annulla il residuo', correct: 'Correggi i cartoni', help: 'Come usare lo stabilimento', scrap: 'Registra uno scarto', consume: 'Consumo interno', return: 'Registra un reso da controllare' } as Record<string, string>)[modal.type]}</h2></div><button className="icon-button" aria-label="Chiudi finestra" disabled={busy} onClick={() => setModal(null)}><X size={20}/></button></header>
 {modal.type === 'help' ? <div className="panel-body stack"><p>Inizia da <b>Magazzino → Prodotti</b>, poi registra le quantità realmente presenti.</p><p>In <b>Produzione</b> identifica l’articolo, apri la lavorazione e aggiungi i cartoni contati. <b>Chiudi / salva</b> conserva la lavorazione e libera la postazione.</p><p>In <b>Ordini</b> prenota la merce per una destinazione, segna pronto ogni uscita con le quantità vere e registra la partenza con il riferimento del documento (FT o DDT).</p><p>In <b>Storico attività</b> controlla lo storico o esporta l’archivio. In <b>Configurazione</b> trovi lo stato dei collegamenti.</p><div className="notice amber">Questa versione usa registrazioni manuali. Le fotocellule non sono ancora collegate.</div></div> : <form onSubmit={submit} autoComplete="off" {...ITALIAN_VALIDITY} onInvalidCapture={onFormInvalid}><div className="panel-body stack">{error && <div ref={modalErrorRef} role="alert" className="alert-error" style={{ scrollMarginTop: 12 }}>{error}</div>}
 {modal.type === 'receive' && (state.products.length ? <div className="form-grid"><Field label="Articolo" wide><select name="productId" required value={receiveProductId} onChange={e => setReceiveProductId(e.target.value)}><option value="">Seleziona un articolo</option>{state.products.map(p => <option key={p.id} value={p.id}>{p.code} · {p.name} ({p.unit})</option>)}</select></Field><Field label="Lotto"><input name="lotCode" required placeholder="Codice lotto reale"/></Field><Field label="Scadenza" hint="Obbligatoria per prodotti e materie prime; facoltativa per gli imballaggi."><input name="expiry" type="date"/></Field><Field label="Ubicazione" hint="Fino a tre aree interne."><input name="area" required list="areas" placeholder="Nome dell’area"/></Field><Field label="Quantità effettiva" hint={receiveProductId ? `Quantità in ${product(receiveProductId)?.unit}. CRT indica cartoni.` : "Seleziona l’articolo per verificare l’unità di misura."}><input name="quantity" type="number" required min="1" step="1"/></Field><p className="form-help span-2">Registra solo la merce ricevuta o contata. La stessa combinazione articolo, lotto e area viene aggiornata, non duplicata.</p></div> : <div className="notice">Prima inserisci almeno un articolo nel catalogo.<button className="button secondary" type="button" onClick={() => open('product')}>Inserisci articolo</button></div>)}
 {modal.type === 'start' && <><Field label="Scansiona o digita il codice articolo"><div className="search-field"><ScanLine size={19}/><input value={code} onChange={e => setCode(e.target.value)} onKeyDown={e => { if (e.key === 'Enter')
                e.preventDefault(); }} required autoFocus placeholder="Codice dell’etichetta"/></div></Field><button type="button" className="button secondary" onClick={() => setCamera(!camera)}><Camera size={17}/>Usa fotocamera</button>{camera && <CameraScan onClose={() => setCamera(false)} onCode={v => { setCode(v); setCamera(false); }}/>}{matched ? <div className="notice"><CheckCircle2 size={20}/><div><b>{matched.name}</b><p>Codice {matched.code}{matched.ean ? ` · EAN ${matched.ean}` : ''}{matched.unit === 'CRT' ? '' : ` · ${matched.unitsPerBox} ${matched.unit} per cartone`} · confezionamento salvato nella lavorazione</p></div></div> : code.trim() && <div className="notice amber">{matchedOther ? `Il codice ${matchedOther.code} esiste ma non è un prodotto finito: non si può avviare una lavorazione.` : 'Codice non presente nel catalogo: avvio non consentito. Controlla l’etichetta o il catalogo.'}</div>}<div className="form-grid"><Field label="Operatore"><input name="operator" required placeholder="Nome del responsabile"/></Field><Field label="IDENT." hint={`${lastIdent ? `Ultimo usato per questo articolo: ${lastIdent}. ` : ''}Al massimo 8 caratteri: lettere, cifre, spazio e / . -`}><input name="ident" required maxLength={8} placeholder="Es. 63/1" value={identDraft} onChange={e => setIdentDraft(e.target.value)}/></Field></div>{matched && <><div className="auto-lot" role="group" aria-label="Lotto e scadenza calcolati"><div><span>Lotto</span><b>{autoLot}</b><small>{todaysLot ? 'già usato oggi per questo articolo' : continuing ? `continuato dal ${prevLot!.day.split('-').reverse().join('/')}` : manualDay ? 'scritto a mano' : 'data di produzione (AAMMGG)'}</small></div><div><span>Scadenza</span><b>{autoExpiry.split('-').reverse().join('/')}</b><small>{todaysLot || continuing ? 'la stessa del lotto' : startLot?.existing ? 'la stessa del lotto già in magazzino' : `${manualDay ? 'data del lotto' : 'produzione'} + ${matched.shelfLifeMonths ?? DEFAULT_SHELF_LIFE_MONTHS} mesi`}</small></div><div><span>Cartone</span><b>{matched.piecesPerCarton ? `${matched.piecesPerCarton} pezzi` : '—'}</b><small>{matched.piecesPerCarton && matched.pieceWeightG ? `${n(matched.piecesPerCarton * matched.pieceWeightG)} g netti` : 'da indicare nella scheda'}</small></div></div>{prevLot && <fieldset className="field"><span>Lotto</span><label className="check-label"><input type="radio" name="lotChoice" checked={!continuing} onChange={() => setLotChoice(null)}/>Lotto di oggi {productionLot(today)}</label><label className="check-label"><input type="radio" name="lotChoice" checked={continuing} onChange={() => setLotChoice(matched.id)}/>Continua il lotto del {prevLot.day.split('-').reverse().join('/')}: {prevLot.lotCode}, scadenza {prevLot.expiry.split('-').reverse().join('/')}</label></fieldset>}{prevHeld && <div className="notice amber" role="status"><TriangleAlert size={20}/><div><p>Il lotto del {prevFound!.day.split('-').reverse().join('/')} · {prevFound!.lotCode} è FERMO (merce bloccata o reso): non si può continuare.</p></div></div>}{todayHeldWarning && <div className="notice amber" role="status"><TriangleAlert size={20}/><div><p>{todayHeldWarning}</p></div></div>}{todaysLot && <p className="form-help">Oggi questo articolo ha già il lotto {todaysLot.lotCode}: si usa questo, con la sua scadenza. Un lotto diverso si scrive dall’iPad della Linea («Scrivi un altro lotto»).</p>}{(state.labels?.length ?? 0) > 0 && (labelChoices.length > 1 ? <Field label="Etichetta" hint="Più modelli abbinati a questo articolo nel catalogo."><select key={matched?.id} name="labelId" defaultValue="" required><option value="" disabled>Scegli l’etichetta</option>{labelChoices.map(l => <option key={l.id} value={l.id}>{l.folder ? `${l.folder} · ` : ''}{l.name} ({l.status})</option>)}</select></Field> : <p className={'form-help'}>{!labelChoices.length ? 'Nessuna etichetta nel catalogo per questo articolo: stampare da ZebraDesigner.' : LABEL_PRINTABLE.includes(labelChoices[0].status) ? `Etichetta: ${labelChoices[0].folder ? `${labelChoices[0].folder} · ` : ''}${labelChoices[0].name}.` : `Etichetta ${labelChoices[0].name}: modello ${labelChoices[0].status}, stampare da ZebraDesigner.`}</p>)}{!todaysLot && !continuing && <details className="lot-override"><summary>Lotto o scadenza diversi (solo se l’etichetta è diversa)</summary><div className="form-grid"><Field label="Lotto diverso" hint="Vuoto = automatico. Data di produzione, 6 cifre AAMMGG: la scadenza parte da quella data; se il lotto c’è già, si usa la sua."><input name="lotCode" placeholder={productionLot(today)} maxLength={80} inputMode="numeric" value={manualLot} onChange={e => setManualLot(e.target.value)}/></Field><Field label="Scadenza diversa" hint="Vuoto = automatica."><input name="expiry" type="date" min={today}/></Field></div>{lotProblem && <div className="notice amber" role="alert"><TriangleAlert size={20}/><div><p>{lotProblem}</p></div></div>}</details>}<LabelPreview product={matched} lotCode={autoLot} expiry={autoExpiry} ident={identDraft.trim()} settings={state.settings} rule={startLot?.existing && startLot.manual ? `lotto ${autoLot} già in magazzino, scadenza ${autoExpiry.split('-').reverse().join('/')} (la sua)` : undefined}/></>}{devicesOn && <fieldset className="field"><span>Conteggio dei cartoni</span><label className="check-label"><input type="radio" name="counting" value="manual" checked={!startDevice} onChange={() => setStartDevice(false)}/>Manuale (aggiungo i cartoni contati)</label><label className="check-label"><input type="radio" name="counting" value="device" checked={startDevice} onChange={() => setStartDevice(true)}/>Fotocellule tramite ponte (in prova: niente conteggi a mano)</label></fieldset>}{devicesOn && startDevice && (() => { const at = Math.max(now, startClock); if (startOpenedAt == null || !startWarningReady({ openedAt: startOpenedAt, receivedAt: liveCount.receivedAt, now: at })) return null; const w = startBridgeWarning({ lastSeenAt: liveCount.live?.lastSeenAt, serverTime: liveCount.serverTime, receivedAt: liveCount.receivedAt, now: at, trial: Boolean(trial) }); return w ? <div className="notice amber" role="alert"><TriangleAlert size={20}/><div><p>{w}</p></div></div> : null; })()}{devicesOn ? null : <input type="hidden" name="counting" value="manual"/>}<p className="form-help">Il conteggio riparte da zero; l’avvio non comanda la macchina.</p></>}
 {modal.type === 'ident' && (() => { const sx = state.sessions.find(x => x.id === modal.id); return <><div className="notice"><PenLine size={22}/><div><b>{sx?.productCode} · {sx?.productName}</b><p>IDENT. attuale: {sx?.ident ?? '—'} · lotto {sx?.lotCode}</p></div></div><div className="form-grid"><Field label="Nuovo IDENT." hint="Al massimo 8 caratteri: lettere, cifre, spazio e / . -. Si cambia senza fermare la lavorazione né il conteggio e resta nello storico. Quando la stampa automatica delle etichette sarà accesa, partirà subito l’etichetta aggiornata."><input name="ident" required maxLength={8} autoFocus placeholder="Es. 63/1"/></Field></div></>; })()}
 {modal.type === 'correct' && (() => { const sx = state.sessions.find(x => x.id === modal.id) ?? (correcting?.id === modal.id ? correcting : undefined); if (!sx) return <div className="notice amber">Lavorazione non trovata: ricarica la pagina.</div>; return <><div className="notice"><PenLine size={22}/><div><b>{sx.productCode} · {sx.productName}</b><p>Lotto {sx.lotCode} · {sx.status === 'closed' ? 'chiusa' : 'in corso'} · {n(sx.cartons)} cartoni{sx.stockLoaded ? `, ${n(sx.loadedQuantity ?? 0)} ${sx.unit ?? ''} in magazzino` : ''}</p></div></div>{(sx.corrections?.length ?? 0) > 0 && <div className="stack"><b>Correzioni precedenti</b>{sx.corrections!.map(c => <small key={c.id}>{date(c.at, true)} · {n(c.before)} → {n(c.after)} · {c.reason} · {c.responsible}</small>)}</div>}<div className="form-grid"><Field label="Cartoni da aggiungere o togliere" hint="Positivo per aggiungere, negativo per togliere (es. -3)."><input name="delta" type="number" step="1" required autoFocus/></Field><Field label="Responsabile"><input name="responsible" required maxLength={100}/></Field><Field label="Causale" wide hint="Obbligatoria: resta nella lavorazione, nel registro delle correzioni e nello storico."><textarea name="reason" required maxLength={300} placeholder="Es. due cartoni non letti dalla fotocellula, verificati in cella"/></Field></div><p className="form-help">{sx.stockLoaded ? 'La correzione aggiorna anche il magazzino dello stesso lotto. Non si possono togliere cartoni bloccati o partiti; i cartoni prenotati tolti tornano «da produrre» negli ordini non pronti (con un ordine pronto la correzione è rifiutata), quelli aggiunti vanno da soli agli ordini in attesa.' : sx.status === 'closed' ? 'Lavorazione chiusa senza carico: il magazzino non cambia.' : 'Lavorazione in corso: cambia il conteggio, il carico avverrà alla chiusura.'}</p><label className="check-label"><input type="checkbox" required/>Ho verificato i cartoni reali e sono autorizzato alla correzione.</label></>; })()}
 {modal.type === 'count' && <><Field label="Cartoni da aggiungere"><input name="cartons" type="number" min="1" step="1" required autoFocus/></Field><p className="form-help">Inserisci soltanto i cartoni aggiuntivi contati. Il totale verrà aggiornato dopo il salvataggio.</p></>}
 {modal.type === 'close' && <><div className="notice"><Save size={22}/><div><b>{current?.productName}</b><p>{current?.source === 'device' ? 'Conteggio da fotocellule' : `${n(current?.cartons || 0)} cartoni letti`} · Lotto {current?.lotCode}</p></div></div><p>La lavorazione viene salvata nello storico. La successiva richiede una nuova identificazione dell’articolo.</p>{current?.source === 'device' ? <div className="form-grid"><Field label="Cartoni contati a mano" hint="Il server non ha ricevuto il conteggio del ponte: indica i cartoni contati, saranno caricati in magazzino."><input name="cartons" type="number" min="0" step="1" required/></Field><Field label="Motivo della chiusura manuale" wide hint="Di norma la lavorazione si chiude con il pulsante sulla linea. Una chiusura qui resta segnalata e va verificata."><textarea name="override" required/></Field></div> : <div className="form-grid"><Field label="Cartoni scartati" hint="Facoltativo. Restano distinti dai cartoni letti."><input name="scrapCartons" type="number" min="0" max={current?.cartons} step="1" defaultValue={0}/></Field><Field label="Nota (obbligatoria se ci sono scarti)"><input name="note" maxLength={300}/></Field></div>}<p className="form-help">Non azzera lo storico. {loadNote}</p><label className="check-label"><input type="checkbox" required/>Ho verificato l’articolo e il conteggio finale.</label></>}
 {modal.type === 'order' && <><OrderCustomer customers={state.customers ?? []} head={orderHead} onChange={setOrderHead} busy={busy} orderHistory={state} onCopyRows={rows => { if (orderRows.some(r => r.productId) && !confirm('Sostituire le righe scritte con quelle dell’ultimo ordine?')) return; setOrderRows(rows); }} onAddCustomer={can('customer.add') ? (code, name) => act({ type: 'customer.add', customer: { code, name } }, 'Cliente aggiunto: è già scelto nell’ordine', { keepOpen: true }) : undefined}/><div className="form-grid"><Field label="Data consigliata (facoltativa)" hint="Il giorno vero lo decide il magazziniere. Con la data, i lotti proposti scadono quel giorno o dopo."><input name="date" type="date" value={orderDate} onChange={e => setOrderDate(e.target.value)}/></Field></div><CarryoverChoices state={state} waiting={orderCarryWaiting} rows={orderRows} choices={carryChoices} onChange={setCarryChoices} today={today} date={orderDate} product={product} disabled={busy}/><div className="stack">{orderRows.map((row, i) => { const p = product(row.productId); const carried = p ? orderCarryTaken.get(p.id) ?? 0 : 0; const plan = p ? allocateFefo(state, p.id, Math.max(0, row.quantity || 0) + carried, today, undefined, orderDate || undefined) : null; return <div className="order-row" key={i}><div className="form-grid"><Field label={'Prodotto ' + (i + 1)}><select required value={row.productId} onChange={e => setOrderRows(r => r.map((v, j) => j === i ? { ...v, productId: e.target.value } : v))}><option value="">Scegli il prodotto</option>{state.products.filter(x => (index.totals(x.id).available > 0 || x.kind === 'finished') && !orderRows.some((o, j) => j !== i && o.productId === x.id)).map(x => <option value={x.id} key={x.id}>{x.code} · {x.name} · {index.totals(x.id).available > 0 ? `${n(index.totals(x.id).available)} ${x.unit} disponibili` : 'niente disponibile: da produrre'}</option>)}</select></Field><Field label="Quantità da prenotare"><div className="split"><input required type="number" min="1" step="1" value={row.quantity} onChange={e => setOrderRows(r => r.map((v, j) => j === i ? { ...v, quantity: Number(e.target.value) } : v))}/>{p && <span className="unit-tag">{p.unit}</span>}{orderRows.length > 1 && <button type="button" className="icon-button" aria-label={'Rimuovi riga ' + (i + 1)} onClick={() => setOrderRows(r => r.filter((_, j) => j !== i))}><X size={17}/></button>}</div></Field></div>{plan && row.quantity > 0 && <div className={'fefo-plan' + (plan.missing ? ' short' : '')} role="status">{carried > 0 && <>Con i {n(carried)} {p!.unit} del riporto. </>}{plan.missing ? <>Disponibili {n(plan.available)} {p!.unit}: {n(plan.missing)} {p!.unit} da produrre (senza lotto, non prenotati: l’ordine li riceve da solo quando entra merce valida).{plan.excludedByDate ? <> Altri {n(plan.excludedByDate)} {p!.unit} scadono prima della data consigliata.</> : null}{plan.lines.length ? ' ' : ''}</> : <>Lotti assegnati in automatico, prima quelli che scadono prima: </>}{plan.lines.length > 0 && <>{plan.lines.map(l => { const lot = lotsById.get(l.lotId)!; return <span key={l.lotId} className="fefo-lot">lotto {lot.code} · scad. {lot.expiry ? lot.expiry.split('-').reverse().join('/') : '—'} · {lot.area} · <b>{n(l.quantity)} {p!.unit}</b></span>; })}</>}</div>}</div>; })}</div><button className="button secondary" type="button" onClick={() => setOrderRows(r => [...r, { productId: '', quantity: 1 }])}><Plus size={16}/>Aggiungi riga</button>{orderMissing(orderAllRows, orderDate) && <fieldset className="wait-choice"><legend>Una parte è da produrre: cosa vuole il cliente?</legend><label className="check-label"><input type="radio" name="waitAll" value="subito" required checked={orderWaitAll === 'subito'} onChange={() => setOrderWaitAll('subito')}/>Parte subito quello che c’è</label><label className="check-label"><input type="radio" name="waitAll" value="tutto" required checked={orderWaitAll === 'tutto'} onChange={() => setOrderWaitAll('tutto')}/>Aspetta tutto (l’ordine resta in attesa di produzione)</label>{orderCarryAllowed && (() => { const empty = carryRestEmpty(state, orderAllRows, today, orderDate); return <label className="check-label"><input type="radio" name="waitAll" value="riporta" required disabled={empty} checked={orderCarryRest} onChange={() => setOrderWaitAll('riporta')}/><span>Parte subito e riporta il resto<small className="wait-choice-help">{empty ? 'Non c’è niente in cella: l’ordine resterebbe vuoto.' : 'Il resto esce da quest’ordine e dal suo documento, ed entra da solo nel prossimo ordine del cliente, con il prezzo di quest’ordine.'}</small></span></label>; })()}</fieldset>}<OrderPallets state={state} need={newOrderNeed(state, orderNeedRows, today, orderDate)} value={orderPallets} onChange={setOrderPallets} disabled={busy}/><p className="form-help">La conferma prenota la merce che c’è. Il fisico verrà aggiornato soltanto alla partenza.</p></>}
 {modal.type === 'block' && selectedLot?.returnRef && <p className="notice span-2">Questo è un reso in quarantena: il blocco non si toglie da qui. Se è buono serve «Esito del reso» (amministrazione), con motivo e responsabile; se non è buono «Scarto».</p>}
 {modal.type === 'block' && <><p>{product(selectedLot?.productId || '')?.name} · Lotto {selectedLot?.code}</p><Field label="Quantità totale da tenere bloccata" hint="Inserisci 0 per sbloccare. Se blocchi merce prenotata, quella quantità torna «da produrre» negli ordini non pronti; la merce di un ordine pronto si blocca solo con «Annulla pronto e blocca»."><input name="blocked" type="number" min="0" step="1" defaultValue={selectedLot?.blocked} required onChange={e => selectedLot && setBlockDraft({ id: selectedLot.id, value: e.target.value })}/></Field>{blockReady && blockReady.orders.length > 0 && <div className="notice amber span-2 block-ready" role="status"><div className="stack"><p>Questo lotto è in {blockReady.orders.length === 1 ? 'un ordine già pronto' : `${blockReady.orders.length} ordini già pronti`}: {blockReady.orders.map(o => `${o.customer} (${n(o.quantity)} ${product(selectedLot?.productId || '')?.unit ?? ''})`).join(', ')}.</p>{blockReady.stop ? <p>{blockReady.stop}</p> : blockWanted <= blockLimit ? <p>Fino a {n(blockLimit)} {product(selectedLot?.productId || '')?.unit ?? ''} bloccati la merce {blockReady.orders.length === 1 ? 'dell’ordine pronto' : 'degli ordini pronti'} non si tocca: basta «Conferma e salva». Se la merce sospetta è anche sulla pedana pronta, scrivi una quantità più alta: comparirà «Annulla pronto e blocca».</p> : <><p>Se la merce è sospetta non deve partire: «Annulla pronto e blocca» toglie il pronto {blockReady.orders.length === 1 ? 'all’ordine' : 'a questi ordini'} (come «Annulla pronto») e blocca il lotto, tutto insieme. Gli ordini possono prendere subito altri lotti: dopo, ristampa il foglio del magazzino.</p><button type="submit" name="unprepare" value="1" className="button primary" style={{ alignSelf: 'flex-start' }} disabled={disabled}>Annulla pronto e blocca</button></>}</div></div>}</>}
 {modal.type === 'transfer' && selectedLot?.returnRef && <ReturnLotFields lot={selectedLot} product={product(selectedLot.productId)} areas={knownAreas(state)} canRelease={can('lot.returnRelease')} onSign={() => { const p = product(selectedLot.productId); setSignJob({ code: p?.code ?? '', name: p?.name ?? '', lot: selectedLot.code, quantity: selectedLot.blocked, unit: p?.unit ?? '', reference: selectedLot.returnRef ?? '', area: selectedLot.area, day: today.split('-').reverse().join('/'), printedAt: new Date().toISOString(), trial: Boolean(trial) }); }}/>}
 {modal.type === 'returndoc' && modal.id && <ReturnDocFields lots={state.lots.filter(l => l.returnRef && l.returnDoc === modal.id && l.blocked > 0)} product={product} areas={knownAreas(state)}/>}
 {modal.type === 'transfer' && !selectedLot?.returnRef && <div className="form-grid"><Field label="Quantità da spostare"><input name="quantity" type="number" min="1" step="1" required/></Field><Field label="Area di destinazione"><input name="area" list="areas" required/></Field><p className="form-help span-2">Sposta solo quantità non bloccate. Se sposti merce prenotata, la prenotazione va con la merce nella nuova area: resta allo stesso ordine. La prenotazione di un ordine pronto non si sposta: con un ordine pronto lo spostamento della sua merce è rifiutato. Il totale dello stabilimento rimane invariato.</p></div>}
 {modal.type === 'adjust' && <div className="form-grid"><Field label="Variazione di quantità" hint="Numero negativo per ridurre, positivo per aggiungere."><input name="delta" type="number" step="1" required/></Field><Field label="Responsabile della verifica"><input name="responsible" required/></Field><Field label="Motivo della rettifica" wide><textarea name="reason" required placeholder="Spiega il risultato del riconteggio o il motivo del movimento."/></Field><p className="form-help span-2">Se la rettifica toglie merce prenotata, i cartoni mancanti tornano «da produrre» negli ordini non pronti; con un ordine pronto è rifiutata.</p><label className="check-label span-2"><input type="checkbox" required/>Ho verificato la quantità reale e sono autorizzato alla rettifica.</label></div>}
 {modal.type === 'prepare' && selectedOrder && <PrepareForm key={selectedOrder.id} order={selectedOrder} state={state} today={today} admin={isAdmin} exitN={exitOf(selectedOrder)} lot={id => lotsById.get(id)} product={product} diff={prepareDiff} onDiff={() => setPrepareDiff(true)} draft={confirmDraft} setDraft={setConfirmDraft} busy={busy}
    onAll={(sheet, load) => { void sendPrepare(selectedOrder, { lines: openOrderLines(selectedOrder).map(l => ({ lotId: l.lotId, quantity: l.quantity - l.shipped })), ...(sheet ? { sheet } : {}), load }); }}
    onSheet={(lines, sheet, load) => { void sendPrepare(selectedOrder, { lines, ...(sheet.length === 4 ? { sheet } : {}), load }); }}
    onUnclear={(note, row) => { void act({ type: 'order.unclear', orderId: selectedOrder.id, note, ...(row ? { row } : {}) }, `Da chiarire: ${selectedOrder.customer}`); }}
    onReprint={() => printPick('sheet', [selectedOrder.id])}/>}
 {modal.type === 'brokenscrap' && selectedOrder && (() => { const entry = modal.broken ? openBroken(selectedOrder).find(b => b.n === modal.broken!.n && b.lotId === modal.broken!.lotId) : undefined; const l = entry ? lotsById.get(entry.lotId) : undefined; return <BrokenScrapForm key={`${modal.broken?.n}-${modal.broken?.lotId}`} order={selectedOrder} entry={entry} lot={l} product={product(l?.productId ?? '')}/>; })()}
 {modal.type === 'unprepare' && selectedOrder && confirmUndoText(confirmUndoPlan(state, selectedOrder, today), state.lots).map(t => <p key={t} className="notice amber">{t}</p>)}
 {modal.type === 'unprepare' && modal.mode === 'correzione' && <p>Il pronto si annulla e si riapre la conferma del carico con le righe di prima: cambia solo quello che è diverso e salva di nuovo. La conferma vecchia resta nello storico.</p>}
 {modal.type === 'unprepare' && <><p>La merce della pedana torna al suo posto in cella. L’ordine di <b>{selectedOrder?.customer}</b> torna da preparare; il foglio dell’uscita {selectedOrder ? exitOf(selectedOrder) : ''} resta valido.{selectedOrder && orderToProduceTotal(selectedOrder) > 0 ? ' L’ordine può ricevere merce nuova: se cambia, ristampa il foglio.' : ''}</p>{selectedOrder?.ts?.number && <p className="notice amber">Se il documento è già emesso in TeamSystem e la merce non parte, annullalo lì (non cancellarlo).</p>}<Field label="Motivo"><textarea key={modal.mode ?? 'annulla'} name="reason" required maxLength={300} defaultValue={modal.mode === 'correzione' ? 'Correzione della conferma del carico' : undefined}/></Field></>}
 {modal.type === 'dispatch' && selectedOrder && <DispatchForm key={selectedOrder.id} order={selectedOrder} state={state} today={today} product={product} lots={id => lotsById.get(id)} isAdmin={isAdmin} startCorrection={modal.mode === 'correzione'} onBlocked={setDispatchBlocked} onIssue={can('ts.issue') ? () => open('tsissue', selectedOrder.id) : undefined}/>}
 {modal.type === 'tsissue' && selectedOrder && <TsIssueFields key={selectedOrder.id} order={selectedOrder} state={state} today={today}/>}
 {modal.type === 'docfix' && selectedOrder && <DocFixFields key={selectedOrder.id} order={selectedOrder} state={state} today={today}/>}
 {modal.type === 'failed' && selectedOrder && <FailedFields key={selectedOrder.id} order={selectedOrder}/>}
 {modal.type === 'swaplot' && selectedOrder && <SwapLotFields key={`${selectedOrder.id}|${swapFrom}|${swapNonce}`} order={selectedOrder} state={state} today={today} product={product} initialFrom={swapFrom} busy={busy} onKeep={can('order.keepLot') ? lotId => { const o = selectedOrder; void act({ type: 'order.keepLot', orderId: o.id, lotId }, 'Lotto confermato: nessun cambio').then(ok => { const next = ok ? altPending(o).find(l => l.lotId !== lotId) : undefined; if (next) openSwap(o.id, next.lotId); }); } : undefined}/>}
 {modal.type === 'fixlot' && selectedOrder && <FixLotFields key={selectedOrder.id} order={selectedOrder} state={state} product={product} onBlocked={setFixBlocked}/>}
 {modal.type === 'palletsfix' && selectedOrder && <PalletsFixFields key={selectedOrder.id} order={selectedOrder} state={state} product={product} onBlocked={setFixBlocked} initialExit={modal.exit}/>}
 {modal.type === 'custref' && selectedOrder && <CustomerRefFields key={selectedOrder.id} order={selectedOrder} today={today}/>}
 {(modal.type === 'epalrese' || modal.type === 'epaladjust') && selectedCustomer && <EpalFields key={selectedCustomer.id + modal.type} kind={modal.type === 'epalrese' ? 'rese' : 'rettifica'} name={selectedCustomer.name} balance={state.epal?.[selectedCustomer.id]}/>}
 {modal.type === 'document' && <><Field label="Riferimento del documento"><input name="documentRef" required placeholder="es. Fattura n. … del …"/></Field><p className="form-help">Il documento viene associato all’ordine e conservato nello storico. Non scarica di nuovo la merce.</p></>}
 {modal.type === 'cancel' && <><p>{selectedOrder?.lines.some(l => l.shipped > 0) ? 'Il residuo' : 'L’ordine'} di <b>{selectedOrder?.customer}</b> non verrà più consegnato. Le prenotazioni verranno liberate; le quantità già partite rimangono nello storico.</p>{selectedOrder?.status === 'prepared' && <p className="notice amber">Se il cliente vuole la parte pronta, registra prima la partenza e poi annulla il resto. La pedana pronta va rimessa a posto in cella.</p>}<Field label="Motivo"><select name="cancelReason" required value={cancelReason} onChange={e => setCancelReason(e.target.value)}><option value="">Scegli il motivo</option>{CANCEL_REASONS.map(r => <option key={r} value={r}>{r}</option>)}</select></Field>{cancelReason === 'Altro' && <Field label="Scrivi il motivo"><input name="cancelNote" required maxLength={280}/></Field>}</>}
 {(modal.type === 'scrap' || modal.type === 'consume') && <><p>{product(selectedLot?.productId || '')?.code} · {product(selectedLot?.productId || '')?.name} · Lotto {selectedLot?.code} · {selectedLot?.area}</p><p className="form-help">Presenti {n(selectedLot?.quantity || 0)} · bloccati {n(selectedLot?.blocked || 0)} · disponibili {n(selectedLot ? index.lot(selectedLot.id).available : 0)} {product(selectedLot?.productId || '')?.unit}. {modal.type === 'scrap' ? 'Lo scarto riduce il fisico con un movimento esplicito.' : 'Il consumo interno riduce il fisico; non vale per merce scaduta o bloccata.'} La merce prenotata tolta torna «da produrre» negli ordini non pronti; con un ordine pronto l’operazione è rifiutata.</p><div className="form-grid"><Field label={modal.type === 'scrap' ? 'Quantità scartata' : 'Quantità consumata'}><input name="quantity" type="number" min="1" step="1" required autoFocus/></Field><Field label="Responsabile"><input name="responsible" required/></Field><Field label="Motivo" wide><textarea name="reason" required/></Field>{modal.type === 'scrap' && <label className="check-label span-2"><input type="checkbox" name="fromBlocked" defaultChecked={(selectedLot?.blocked || 0) > 0}/>Scarta dalla quantità bloccata (es. reso o merce danneggiata già messa da parte)</label>}</div></>}
 {modal.type === 'return' && (state.products.length ? <div className="form-grid"><Field label="Articolo" wide><select name="productId" required value={receiveProductId} onChange={e => setReceiveProductId(e.target.value)}><option value="">Seleziona un articolo</option>{state.products.map(p => <option key={p.id} value={p.id}>{p.code} · {p.name} ({p.unit})</option>)}</select></Field><Field label="Lotto"><input name="lotCode" required/></Field><Field label="Scadenza"><input name="expiry" type="date"/></Field><Field label="Area"><select name="area" defaultValue=""><option value="">Quella del lotto di partenza</option>{knownAreas(state).map(a => <option key={a} value={a}>{a}</option>)}</select></Field><Field label="Quantità resa"><input name="quantity" type="number" min="1" step="1" required/></Field><Field label="Riferimento (cliente, documento)"><input name="reference" required/></Field><Field label="Motivo del reso" wide><textarea name="reason" required/></Field><p className="form-help span-2">Il reso entra tutto bloccato, su una riga sua: non si prenota e non si carica. Con un DDT il reso non supera i cartoni partiti e un DDT che il gestionale non conosce viene rifiutato; se il cliente ha rifiutato tutta la consegna usa «Consegna non riuscita» sull’ordine.</p><label className="check-label span-2"><input type="checkbox" name="printSign" defaultChecked/>Stampa il cartello RESO appena il reso è registrato, da attaccare alla pedana</label></div> : <div className="notice">Prima inserisci almeno un articolo nel catalogo.</div>)}
 <datalist id="areas">{[...new Set(state.lots.map(l => l.area))].map(area => <option value={area} key={area}/>)}</datalist>
 </div><footer>{modal.type === 'start' && lotProblem && <p className="pal-block" role="status">Lotto diverso: {lotProblem}</p>}{modal.type === 'order' && orderPalletsBlock(state, newOrderNeed(state, orderNeedRows, today, orderDate), orderPallets) && <p className="pal-block">{orderPalletsBlock(state, newOrderNeed(state, orderNeedRows, today, orderDate), orderPallets)}</p>}<button type="button" className="button secondary" disabled={busy} onClick={() => setModal(null)}>Indietro</button><button className="button primary" hidden={(modal.type === 'prepare' && !prepareDiff) || (modal.type === 'dispatch' && dispatchBlocked)} disabled={disabled || (modal.type === 'prepare' && Boolean(selectedOrder) && Boolean(sheetStatus(selectedOrder!, confirmDraft.sheet).blocked)) || (modal.type === 'prepare' && prepareDiff && Boolean(selectedOrder) && loadBlockers(state, selectedOrder!, confirmDraft, isAdmin ? 'amministrazione' : 'laboratorio', today).length > 0) || (modal.type === 'order' && Boolean(orderPalletsBlock(state, newOrderNeed(state, orderNeedRows, today, orderDate), orderPallets))) || ((modal.type === 'fixlot' || modal.type === 'palletsfix') && fixBlocked) || (modal.type === 'start' && (!matched || Boolean(lotProblem))) || ((modal.type === 'receive' || modal.type === 'return') && !state.products.length)} type="submit">{busy ? 'Salvataggio…' : modal.type === 'start' ? 'Conferma e avvia' : modal.type === 'close' ? 'Salva lavorazione' : modal.type === 'correct' ? 'Registra la correzione' : modal.type === 'order' ? 'Conferma e prenota' : ({ prepare: 'Salva la conferma', brokenscrap: 'Registra lo scarto', ...(modal.mode === 'correzione' ? { unprepare: 'Annulla il pronto e correggi' } : {}), dispatch: 'Registra la partenza', tsissue: 'Registra il documento', docfix: 'Correggi il documento', swaplot: 'Registra il lotto preso', fixlot: 'Correggi il lotto partito', palletsfix: 'Salva le pedane', failed: 'Registra la consegna non riuscita', custref: 'Salva il riferimento', epalrese: 'Registra le EPAL rese', epaladjust: 'Registra la rettifica' } as Record<string, string>)[modal.type] ?? 'Conferma e salva'}<Check size={17}/></button></footer></form>}
 </section></div>}
 </div>;
}
