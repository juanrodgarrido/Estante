"use client";

import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, BookX, CameraOff, Keyboard, Loader2, ScanBarcode, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { checkIsbn, isBookEan, ISBN_MESSAGES } from "@/lib/isbn";

type View =
  | "scanning"
  | "lookup"
  | "manual"
  | "notfound"
  | "failed"
  | "denied"
  | "nocamera"
  | "camera-error"
  | "reader-error";

type Detector = { detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>> };
type NativeDetectorCtor = {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats(): Promise<string[]>;
};

const SCAN_INTERVAL_MS = 150;
const NOTICE_MS = 2500;

/** BarcodeDetector del navegador (Chrome en Android) o, si no existe, el de ZXing/WebAssembly. */
async function createDetector(): Promise<Detector> {
  const Native = (window as unknown as { BarcodeDetector?: NativeDetectorCtor }).BarcodeDetector;
  if (Native) {
    try {
      if ((await Native.getSupportedFormats()).includes("ean_13")) return new Native({ formats: ["ean_13"] });
    } catch {
      // Se usa el lector de ZXing.
    }
  }
  // Solo se descarga aquí, al abrir el escáner sin soporte nativo (iPhone, escritorio).
  const lib = await import("barcode-detector/ponyfill");
  await lib.prepareZXingModule({
    overrides: {
      // El .wasm se sirve desde nuestro dominio (scripts/copy-zxing-wasm.mts), no desde jsDelivr.
      locateFile: (path: string, prefix: string) =>
        path.endsWith(".wasm") ? `/zxing/zxing_reader.wasm?v=${lib.ZXING_WASM_VERSION}` : prefix + path,
    },
    fireImmediately: true,
  });
  return new lib.BarcodeDetector({ formats: ["ean_13"] });
}

function cameraProblem(error: unknown): View {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError" || name === "PermissionDeniedError") return "denied";
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError") return "nocamera";
  return "camera-error";
}

export function IsbnScanner({ onClose, onTextSearch }: { onClose: () => void; onTextSearch: () => void }) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const handledRef = useRef(false);
  const lastNoticeRef = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [view, setView] = useState<View>("scanning");
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [visible, setVisible] = useState(true);
  const [notice, setNotice] = useState("");
  const [scannedIsbn, setScannedIsbn] = useState("");
  const [message, setMessage] = useState("");
  const [manual, setManual] = useState("");
  const [manualError, setManualError] = useState("");

  const cameraWanted = view === "scanning";

  async function lookup(isbn: string) {
    handledRef.current = true;
    setScannedIsbn(isbn);
    setView("lookup");
    try {
      const response = await fetch(`/api/books/isbn/${isbn}`);
      const body = (await response.json().catch(() => null)) as { publicId?: string; error?: string } | null;
      if (response.ok && body?.publicId) {
        router.push(`/libro/${body.publicId}`);
        // La búsqueda queda en segundo plano (Next la oculta, no la desmonta): sin escáner abierto al volver.
        onClose();
        return;
      }
      if (response.status === 404) {
        setView("notfound");
        return;
      }
      setMessage(body?.error ?? "No hemos podido buscar el libro. Inténtalo de nuevo.");
      setView("failed");
    } catch {
      setMessage("No hemos podido conectar. Comprueba tu conexión e inténtalo de nuevo.");
      setView("failed");
    }
  }

  function showNotice(text: string) {
    setNotice(text);
    clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(""), NOTICE_MS);
  }

  const onCode = useEffectEvent((code: string) => {
    if (handledRef.current) return;
    if (isBookEan(code)) {
      navigator.vibrate?.(50);
      void lookup(code);
      return;
    }
    const last = lastNoticeRef.current;
    const now = Date.now();
    if (last.code === code && now - last.at < NOTICE_MS) return;
    lastNoticeRef.current = { code, at: now };
    showNotice("Ese código no es de un libro. Busca el de la contraportada (empieza por 978 o 979).");
  });

  // La cámara solo está encendida mientras se escanea y la pantalla está a la vista.
  useEffect(() => {
    const video = videoRef.current;
    if (!cameraWanted || !visible || !video) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function start(video: HTMLVideoElement) {
      if (!navigator.mediaDevices?.getUserMedia) {
        setView("nocamera");
        return;
      }
      try {
        const opened = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          // Se cerró mientras se pedía la cámara: se apaga lo que llegue.
          opened.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = opened;
      } catch (error) {
        if (!cancelled) setView(cameraProblem(error));
        return;
      }

      // Enfoque continuo donde se pueda (Android); iOS lo ignora.
      void stream
        .getVideoTracks()[0]
        ?.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] })
        .catch(() => undefined);

      let detector: Detector;
      try {
        video.srcObject = stream;
        const [created] = await Promise.all([createDetector(), video.play().catch(() => undefined)]);
        detector = created;
      } catch {
        if (!cancelled) setView("reader-error");
        return;
      }
      if (cancelled) return;
      setReady(true);

      const tick = async () => {
        if (cancelled) return;
        try {
          if (video.readyState >= 2) {
            for (const barcode of await detector.detect(video)) {
              if (!cancelled) onCode(barcode.rawValue);
            }
          }
        } catch {
          // Un fotograma que no se puede leer no detiene el escáner.
        }
        if (!cancelled && !handledRef.current) timer = setTimeout(tick, SCAN_INTERVAL_MS);
      };
      void tick();
    }
    void start(video);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
    };
  }, [cameraWanted, visible, attempt]);

  // En segundo plano (sobre todo en la PWA de iOS) la cámara se apaga y vuelve al regresar.
  useEffect(() => {
    const sync = () => setVisible(document.visibilityState === "visible");
    const hide = () => setVisible(false);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", sync);
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => () => clearTimeout(noticeTimerRef.current), []);

  useEffect(() => {
    if (view === "manual") inputRef.current?.focus();
  }, [view]);

  function restartCamera() {
    handledRef.current = false;
    setReady(false);
    setNotice("");
    setAttempt((count) => count + 1);
    setView("scanning");
  }

  function openManual() {
    setManualError("");
    setView("manual");
  }

  function submitManual(event: FormEvent) {
    event.preventDefault();
    const result = checkIsbn(manual);
    if (!result.ok) {
      setManualError(ISBN_MESSAGES[result.problem]);
      return;
    }
    setManualError("");
    void lookup(result.value.isbn13);
  }

  const onCamera = view === "scanning" || view === "lookup";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Escanear código de barras"
      className={`fixed inset-0 z-[60] flex flex-col overscroll-none ${onCamera ? "bg-black text-white" : "bg-background text-foreground"}`}
      style={{
        paddingTop: "var(--safe-top)",
        paddingBottom: "var(--safe-bottom)",
        paddingLeft: "var(--safe-left)",
        paddingRight: "var(--safe-right)",
      }}
    >
      {view === "scanning" || view === "lookup" ? (
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          aria-hidden
          className={`absolute inset-0 size-full object-cover ${view === "scanning" && ready ? "" : "invisible"}`}
        />
      ) : null}

      <div className="relative z-10 flex items-center justify-between px-3 pt-3">
        <h2 className={`px-2 text-lg font-semibold ${onCamera ? "" : "text-foreground"}`}>Escanear libro</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar escáner"
          className={`flex size-11 items-center justify-center rounded-full ${onCamera ? "bg-black/40 text-white active:bg-black/60" : "text-foreground active:bg-muted"}`}
        >
          <X className="size-6" aria-hidden />
        </button>
      </div>

      {view === "scanning" ? (
        <>
          <div className="relative z-10 flex flex-1 flex-col items-center justify-center gap-5 px-6">
            <div className="relative aspect-[8/5] w-[80%] max-w-sm rounded-2xl shadow-[0_0_0_100vmax_rgba(0,0,0,0.55)]">
              {(["left-0 top-0 border-l-4 border-t-4 rounded-tl-2xl", "right-0 top-0 border-r-4 border-t-4 rounded-tr-2xl", "bottom-0 left-0 border-b-4 border-l-4 rounded-bl-2xl", "bottom-0 right-0 border-b-4 border-r-4 rounded-br-2xl"] as const).map((corner) => (
                <span key={corner} aria-hidden className={`absolute size-8 border-white ${corner}`} />
              ))}
            </div>
            <p className="text-center text-base font-medium drop-shadow">
              {ready ? "Centra el código de barras del libro" : "Iniciando la cámara…"}
            </p>
            <div aria-live="polite" role="status" className="min-h-12">
              {notice ? (
                <p className="max-w-xs rounded-2xl bg-amber-400 px-4 py-2 text-center text-sm font-medium text-black">
                  {notice}
                </p>
              ) : null}
            </div>
          </div>
          <div className="relative z-10 flex justify-center px-6 pb-6">
            <button
              type="button"
              onClick={openManual}
              className="flex h-12 items-center gap-2 rounded-full bg-white/20 px-6 text-base font-medium text-white backdrop-blur-md active:bg-white/30"
            >
              <Keyboard className="size-5" aria-hidden />
              Escribir ISBN
            </button>
          </div>
        </>
      ) : null}

      {view === "lookup" ? (
        <div role="status" className="relative z-10 flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <Loader2 className="size-8 animate-spin" aria-hidden />
          <p className="text-lg font-medium">Buscando el libro…</p>
          <p className="text-sm text-white/70">ISBN {scannedIsbn}</p>
        </div>
      ) : null}

      {view === "manual" ? (
        <form onSubmit={submitManual} className="mx-auto flex w-full max-w-sm flex-1 flex-col gap-4 px-gutter pt-6">
          <label htmlFor="isbn-manual" className="text-lg font-semibold">
            Escribe el ISBN
          </label>
          <p className="-mt-2 text-sm text-muted-foreground">
            Lo encontrarás en la contraportada, junto al código de barras. Tiene 10 o 13 dígitos.
          </p>
          <Input
            id="isbn-manual"
            ref={inputRef}
            value={manual}
            onChange={(event) => {
              setManual(event.target.value);
              setManualError("");
            }}
            inputMode="text"
            enterKeyHint="search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={30}
            placeholder="978-84-663-4545-5"
            aria-invalid={manualError ? true : undefined}
            aria-describedby={manualError ? "isbn-manual-error" : undefined}
          />
          {manualError ? (
            <p id="isbn-manual-error" role="alert" className="-mt-2 text-sm text-destructive">
              {manualError}
            </p>
          ) : null}
          <Button type="submit" size="lg" disabled={manual.trim() === ""}>
            Buscar libro
          </Button>
          <Button type="button" variant="ghost" size="lg" onClick={restartCamera}>
            <ScanBarcode className="size-5" aria-hidden />
            Usar la cámara
          </Button>
        </form>
      ) : null}

      {view === "notfound" ? (
        <Panel icon={BookX} title="No hemos encontrado este ISBN" text={`El ISBN ${scannedIsbn} no está en nuestras fuentes. Prueba a buscarlo por título o autor.`}>
          <Button size="lg" onClick={onTextSearch}>
            Buscar por texto
          </Button>
          <Button size="lg" variant="outline" onClick={restartCamera}>
            Escanear otro
          </Button>
        </Panel>
      ) : null}

      {view === "failed" ? (
        <Panel icon={AlertCircle} title="No hemos podido buscar" text={message}>
          <Button size="lg" onClick={() => void lookup(scannedIsbn)}>
            Reintentar
          </Button>
          <Button size="lg" variant="outline" onClick={restartCamera}>
            Escanear otro
          </Button>
        </Panel>
      ) : null}

      {view === "denied" ? (
        <Panel icon={CameraOff} title="Sin permiso para usar la cámara" text="Estante necesita la cámara para leer el código de barras. Para activarla:">
          <ul className="space-y-2 text-left text-sm text-muted-foreground">
            <li>
              <strong className="text-foreground">iPhone, en Safari:</strong> toca «aA» en la barra de direcciones › Ajustes del sitio web › Cámara › Permitir.
            </li>
            <li>
              <strong className="text-foreground">iPhone, app instalada:</strong> Ajustes › Apps › Safari › Cámara (o Ajustes › Privacidad y seguridad › Cámara), permite el acceso y vuelve a abrir Estante.
            </li>
            <li>
              <strong className="text-foreground">Android:</strong> toca el candado de la barra de direcciones › Permisos › Cámara › Permitir. En la app instalada: mantén pulsado su icono › Información › Permisos.
            </li>
          </ul>
          <Button size="lg" onClick={restartCamera}>
            Volver a intentarlo
          </Button>
          <Button size="lg" variant="outline" onClick={openManual}>
            Escribir ISBN
          </Button>
        </Panel>
      ) : null}

      {view === "nocamera" ? (
        <Panel icon={CameraOff} title="No hay cámara disponible" text="Este dispositivo no tiene cámara o el navegador no permite usarla aquí. Puedes escribir el ISBN a mano.">
          <Button size="lg" onClick={openManual}>
            Escribir ISBN
          </Button>
        </Panel>
      ) : null}

      {view === "camera-error" ? (
        <Panel icon={CameraOff} title="No hemos podido abrir la cámara" text="Puede que otra app la esté usando. Ciérrala e inténtalo de nuevo, o escribe el ISBN a mano.">
          <Button size="lg" onClick={restartCamera}>
            Volver a intentarlo
          </Button>
          <Button size="lg" variant="outline" onClick={openManual}>
            Escribir ISBN
          </Button>
        </Panel>
      ) : null}

      {view === "reader-error" ? (
        <Panel icon={AlertCircle} title="No hemos podido cargar el lector" text="Comprueba tu conexión e inténtalo de nuevo, o escribe el ISBN a mano.">
          <Button size="lg" onClick={restartCamera}>
            Volver a intentarlo
          </Button>
          <Button size="lg" variant="outline" onClick={openManual}>
            Escribir ISBN
          </Button>
        </Panel>
      ) : null}
    </div>
  );
}

function Panel({
  icon: Icon,
  title,
  text,
  children,
}: {
  icon: typeof AlertCircle;
  title: string;
  text: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-sm flex-1 flex-col items-center justify-center gap-4 px-gutter pb-10 text-center">
      <span className="flex size-14 items-center justify-center rounded-full bg-secondary text-primary">
        <Icon className="size-7" aria-hidden />
      </span>
      <h3 className="text-2xl font-semibold leading-snug">{title}</h3>
      <p className="text-pretty text-base text-muted-foreground">{text}</p>
      <div className="flex w-full flex-col gap-3">{children}</div>
    </div>
  );
}
