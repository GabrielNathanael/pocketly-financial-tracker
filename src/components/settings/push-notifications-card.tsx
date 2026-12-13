"use client";

import React, { useEffect, useState } from "react";
import { Bell, BellOff, BellRing } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/i18n/language-context";
import { cn } from "@/lib/utils/cn";
import { deletePushSubscription, savePushSubscription } from "@/actions/push";

type SupportState = "checking" | "supported" | "unsupported";

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const output = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i++) {
    output[i] = rawData.charCodeAt(i);
  }
  return output;
}

export function PushNotificationsCard() {
  const { t } = useLanguage();
  const [support, setSupport] = useState<SupportState>("checking");
  const [registration, setRegistration] =
    useState<ServiceWorkerRegistration | null>(null);
  const [subscription, setSubscription] = useState<PushSubscription | null>(
    null,
  );
  const [isWorking, setIsWorking] = useState(false);

  useEffect(() => {
    let mounted = true;

    (async () => {
      if (
        !("serviceWorker" in navigator) ||
        !("PushManager" in window) ||
        !("Notification" in window)
      ) {
        if (mounted) setSupport("unsupported");
        return;
      }

      // The service worker is only registered in production builds; without
      // it there is nothing to show notifications through.
      const reg = await navigator.serviceWorker.getRegistration();
      if (!mounted) return;
      if (!reg) {
        setSupport("unsupported");
        return;
      }

      setRegistration(reg);
      const sub = await reg.pushManager.getSubscription();
      if (!mounted) return;
      setSubscription(sub);
      setSupport("supported");
    })();

    return () => {
      mounted = false;
    };
  }, []);

  const isEnabled = Boolean(subscription);
  const isSupported = support === "supported";

  const handleEnable = async () => {
    setIsWorking(true);
    try {
      const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      if (!registration || !publicKey) {
        toast.error(t.settings.pushUnavailable);
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        toast.error(t.settings.pushDenied);
        return;
      }

      const sub = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
      });
      const json = sub.toJSON();
      const res = await savePushSubscription({
        endpoint: sub.endpoint,
        keys: {
          p256dh: json.keys?.p256dh ?? "",
          auth: json.keys?.auth ?? "",
        },
      });

      if (res?.error) {
        await sub.unsubscribe();
        toast.error(t.settings.pushEnableFailed);
        return;
      }

      setSubscription(sub);
      toast.success(t.settings.pushEnableSuccess);
    } catch (err) {
      console.error("push subscribe failed", err);
      toast.error(t.settings.pushEnableFailed);
    } finally {
      setIsWorking(false);
    }
  };

  const handleDisable = async () => {
    if (!subscription) return;
    setIsWorking(true);
    try {
      const endpoint = subscription.endpoint;
      await subscription.unsubscribe();
      await deletePushSubscription(endpoint);
      setSubscription(null);
      toast.success(t.settings.pushDisableSuccess);
    } catch (err) {
      console.error("push unsubscribe failed", err);
      toast.error(t.settings.pushEnableFailed);
    } finally {
      setIsWorking(false);
    }
  };

  return (
    <div className="p-4 sm:p-5 rounded-xl glass flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-9 h-9 rounded-lg bg-surface-subtle border border-border text-foreground flex items-center justify-center shrink-0">
          {isEnabled ? (
            <BellRing className="w-4 h-4" />
          ) : (
            <BellOff className="w-4 h-4" />
          )}
        </div>
        <div className="flex flex-col min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
              {t.settings.pushTitle}
            </h3>
            <span
              className={cn(
                "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold border",
                isEnabled
                  ? "bg-success-muted text-success border-success/20"
                  : "bg-surface-subtle text-foreground-secondary border-border",
              )}
            >
              {isEnabled
                ? t.settings.pushEnabled
                : t.settings.pushDisabled}
            </span>
          </div>
          <p className="text-xs text-foreground-secondary mt-0.5">
            {t.settings.pushDesc}
          </p>
          {support === "unsupported" && (
            <p className="text-[11px] text-warning mt-1.5 flex items-center gap-1.5">
              <Bell className="w-3 h-3 shrink-0" />
              <span>{t.settings.pushUnsupported}</span>
            </p>
          )}
        </div>
      </div>

      <div className="shrink-0 w-full sm:w-auto">
        {isEnabled ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleDisable}
            isLoading={isWorking}
            className="w-full sm:w-auto"
          >
            {t.settings.pushDisableBtn}
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            onClick={handleEnable}
            isLoading={isWorking}
            disabled={support !== "checking" && !isSupported}
            className="w-full sm:w-auto"
          >
            {t.settings.pushEnableBtn}
          </Button>
        )}
      </div>
    </div>
  );
}
