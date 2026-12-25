import { useEffect, useRef, useState } from "react";

interface QrCodeCanvasProps {
  uri: string;
}

export function QrCodeCanvas({ uri }: QrCodeCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [renderFailed, setRenderFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setRenderFailed(false);

    async function draw() {
      try {
        const QRCode = await import("qrcode");
        if (cancelled || !canvasRef.current) return;
        await QRCode.toCanvas(canvasRef.current, uri, {
          width: 200,
          margin: 2,
          errorCorrectionLevel: "M",
        });
      } catch {
        if (!cancelled) {
          setRenderFailed(true);
        }
      }
    }

    void draw();
    return () => {
      cancelled = true;
    };
  }, [uri]);

  if (renderFailed) {
    return (
      <p className="text-xs text-ink-muted">
        Could not draw QR code here. Type the key below into your authenticator app instead.
      </p>
    );
  }

  return (
    <div className="inline-flex rounded-md border border-border bg-white p-3">
      <canvas ref={canvasRef} width={200} height={200} aria-label="Authenticator QR code" />
    </div>
  );
}
