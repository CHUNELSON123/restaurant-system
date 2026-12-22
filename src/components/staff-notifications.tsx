import { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Bell, Volume2, VolumeX } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useStaff } from "@/hooks/use-staff";
import { supabase } from "@/integrations/supabase/client";
import { isNotificationAudioReady, playNotificationAlarm, unlockNotificationAudio } from "@/lib/notification-sound";
import { useI18n, type MessageKey } from "@/lib/i18n";

const db = supabase as unknown as SupabaseClient;

type NotificationEvent = "order_sent_to_kitchen" | "meal_ready";

interface StaffNotification {
  id: string;
  restaurant_id: string;
  recipient_id: string;
  order_id: string;
  event_type: NotificationEvent;
  item_name: string;
  quantity: number;
  table_label: string | null;
  created_at: string;
  read_at: string | null;
}

function notificationTitle(eventType: NotificationEvent, t: (key: MessageKey) => string) {
  return eventType === "order_sent_to_kitchen"
    ? t("notifications.orderSentTitle")
    : t("notifications.mealReadyTitle");
}

function notificationDescription(notification: StaffNotification, t: (key: MessageKey) => string) {
  const location = notification.table_label
    ? t("notifications.table") + " " + notification.table_label
    : t("notifications.order") + " #" + notification.order_id.slice(0, 8).toUpperCase();

  return notification.item_name + " × " + notification.quantity + " · " + location;
}

const SOUND_ENABLED_KEY = "restaurant-staff-notification-sound-enabled";
const SOUND_VOLUME_KEY = "restaurant-staff-notification-sound-volume";

function readSoundEnabledPreference() {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(SOUND_ENABLED_KEY) !== "off";
  } catch {
    return true;
  }
}

function readSoundVolumePreference() {
  if (typeof window === "undefined") return 1;
  try {
    const saved = Number(window.localStorage.getItem(SOUND_VOLUME_KEY));
    return Number.isFinite(saved) && saved >= 0.35 && saved <= 1 ? saved : 1;
  } catch {
    return 1;
  }
}

function isMissingNotificationTable(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: unknown; message?: unknown };
  const code = typeof candidate.code === "string" ? candidate.code : "";
  const message = typeof candidate.message === "string" ? candidate.message.toLowerCase() : "";
  return (
    code === "PGRST205" ||
    code === "42P01" ||
    (message.includes("staff_notifications") && (
      message.includes("does not exist") ||
      message.includes("could not find the table") ||
      message.includes("schema cache")
    ))
  );
}

function formatNotificationTime(value: string, language: "en" | "fr") {
  return new Intl.DateTimeFormat(language === "fr" ? "fr-FR" : "en-GB", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}

export function StaffNotifications() {
  const staff = useStaff();
  const { t, lang } = useI18n();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(readSoundEnabledPreference);
  const [soundVolume, setSoundVolume] = useState(readSoundVolumePreference);
  const [soundReady, setSoundReady] = useState(isNotificationAudioReady);
  const lastSoundAtRef = useRef(0);
  const [desktopPermission, setDesktopPermission] = useState<NotificationPermission | "unsupported">(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
    return window.Notification.permission;
  });

  const canReceiveNotifications = staff.role === "waiter" || staff.role === "kitchen_staff";
  const queryKey = ["staff-notifications", staff.restaurant.id, staff.userId] as const;

  const notificationsQuery = useQuery({
    queryKey,
    enabled: canReceiveNotifications,
    queryFn: async () => {
      const { data, error } = await db
        .from("staff_notifications")
        .select("id,restaurant_id,recipient_id,order_id,event_type,item_name,quantity,table_label,created_at,read_at")
        .eq("restaurant_id", staff.restaurant.id)
        .eq("recipient_id", staff.userId)
        .order("created_at", { ascending: false })
        .limit(30);

      if (error) throw error;
      return (data ?? []) as unknown as StaffNotification[];
    },
  });

  const markReadMutation = useMutation({
    mutationFn: async (notificationId: string) => {
      const { error } = await db
        .from("staff_notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("id", notificationId)
        .eq("recipient_id", staff.userId)
        .is("read_at", null);

      if (error) throw error;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: () => {
      toast.error(t("notifications.markReadFailed"));
    },
  });

  useEffect(() => {
    const handleAudioReady = () => setSoundReady(true);
    window.addEventListener("restaurant-notification-audio-ready", handleAudioReady);
    return () => window.removeEventListener("restaurant-notification-audio-ready", handleAudioReady);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(SOUND_ENABLED_KEY, soundEnabled ? "on" : "off");
      window.localStorage.setItem(SOUND_VOLUME_KEY, String(soundVolume));
    } catch {
      // Storage may be unavailable in private browsing; sound still works for this session.
    }
  }, [soundEnabled, soundVolume]);

  useEffect(() => {
    if (!canReceiveNotifications) return;

    const channel = supabase
      .channel("staff-notifications:" + staff.restaurant.id + ":" + staff.userId)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "staff_notifications",
          filter: "recipient_id=eq." + staff.userId,
        },
        (payload) => {
          const notification = payload.new as unknown as StaffNotification;
          if (
            notification.restaurant_id !== staff.restaurant.id ||
            notification.recipient_id !== staff.userId
          ) {
            return;
          }

          void queryClient.invalidateQueries({ queryKey });

          const title = notificationTitle(notification.event_type, t);
          const description = notificationDescription(notification, t);
          const target = notification.event_type === "order_sent_to_kitchen" ? "/kitchen" : "/orders";

          toast.info(title, { description, duration: 8000 });

          // Multiple meals from the same order can arrive together; play one alarm per burst.
          const now = Date.now();
          if (soundEnabled && now - lastSoundAtRef.current > 1200) {
            lastSoundAtRef.current = now;
            if (playNotificationAlarm(soundVolume)) setSoundReady(true);
          }

          if (
            desktopPermission === "granted" &&
            typeof document !== "undefined" &&
            document.visibilityState !== "visible"
          ) {
            try {
              const desktopNotification = new window.Notification(title, {
                body: description,
                tag: notification.id,
              });
              desktopNotification.onclick = () => {
                window.focus();
                void navigate({ to: target });
                desktopNotification.close();
              };
            } catch (error) {
              console.warn("Could not show the desktop notification.", error);
            }
          }
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.warn("Staff notifications realtime connection:", status);
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [
    canReceiveNotifications,
    desktopPermission,
    soundEnabled,
    soundVolume,
    navigate,
    queryClient,
    staff.restaurant.id,
    staff.userId,
    t,
  ]);

  if (!canReceiveNotifications) return null;

  const notifications = notificationsQuery.data ?? [];
  const unreadCount = notifications.filter((notification) => !notification.read_at).length;
  const notificationTableMissing = isMissingNotificationTable(notificationsQuery.error);

  async function enableSoundAlerts() {
    const ready = await unlockNotificationAudio();
    if (!ready) {
      toast.error(t("notifications.soundError"));
      return;
    }

    setSoundEnabled(true);
    setSoundReady(true);
    playNotificationAlarm(soundVolume);
    toast.success(t("notifications.soundEnabled"));
  }

  async function testSoundAlerts() {
    if (!isNotificationAudioReady()) {
      const ready = await unlockNotificationAudio();
      if (!ready) {
        toast.error(t("notifications.soundError"));
        return;
      }
      setSoundReady(true);
    }

    if (!playNotificationAlarm(soundVolume)) {
      toast.error(t("notifications.soundError"));
    }
  }

  function disableSoundAlerts() {
    setSoundEnabled(false);
  }

  async function enableDesktopNotifications() {
    if (typeof window === "undefined" || !("Notification" in window)) {
      setDesktopPermission("unsupported");
      return;
    }

    try {
      const permission = await window.Notification.requestPermission();
      setDesktopPermission(permission);
      if (permission === "granted") {
        toast.success(t("notifications.desktopEnabled"));
      } else {
        toast.error(t("notifications.desktopDenied"));
      }
    } catch {
      toast.error(t("notifications.desktopDenied"));
    }
  }

  function openNotification(notification: StaffNotification) {
    if (!notification.read_at) markReadMutation.mutate(notification.id);
    setOpen(false);
    void navigate({
      to: notification.event_type === "order_sent_to_kitchen" ? "/kitchen" : "/orders",
    });
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={t("notifications.title")}
          title={t("notifications.title")}
        >
          <Bell className="size-4" />
          {unreadCount > 0 ? (
            <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-none text-destructive-foreground">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(23rem,calc(100vw-2rem))] p-0">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">{t("notifications.title")}</h2>
          {unreadCount > 0 ? <Badge variant="secondary">{unreadCount}</Badge> : null}
        </div>

        <div className="space-y-2 border-b border-border px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium">{t("notifications.soundLabel")}</span>
            <Badge variant={soundEnabled ? "default" : "secondary"}>
              {soundEnabled ? t("notifications.soundEnabled") : t("notifications.soundDisabled")}
            </Badge>
          </div>
          {soundEnabled ? (
            <>
              {!soundReady ? (
                <p className="text-xs text-muted-foreground">{t("notifications.soundActivationHint")}</p>
              ) : null}
              <div className="flex gap-2">
                <Button variant="outline" size="sm" className="flex-1" onClick={() => void testSoundAlerts()}>
                  <Volume2 />{t("notifications.testSound")}
                </Button>
                <Button variant="ghost" size="sm" onClick={disableSoundAlerts}>
                  <VolumeX />{t("notifications.disableSound")}
                </Button>
              </div>
              <label className="block space-y-1 text-xs text-muted-foreground">
                <span className="flex justify-between">
                  <span>{t("notifications.soundVolume")}</span>
                  <span>{Math.round(soundVolume * 100)}%</span>
                </span>
                <input
                  type="range"
                  min="0.35"
                  max="1"
                  step="0.05"
                  value={soundVolume}
                  onChange={(event) => setSoundVolume(Number(event.target.value))}
                  aria-label={t("notifications.soundVolume")}
                  className="w-full accent-primary"
                />
              </label>
            </>
          ) : (
            <Button variant="outline" size="sm" className="w-full" onClick={() => void enableSoundAlerts()}>
              <Volume2 />{t("notifications.enableSound")}
            </Button>
          )}
        </div>

        <div className="max-h-80 overflow-y-auto">
          {notificationsQuery.isPending ? (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t("common.loading")}</p>
          ) : notificationsQuery.isError ? (
            <div className="space-y-2 px-4 py-6 text-center">
              <p className="text-sm text-destructive">{notificationTableMissing ? t("notifications.databaseNotReady") : t("common.error")}</p>
              <Button variant="outline" size="sm" onClick={() => void notificationsQuery.refetch()}>
                {t("common.retry")}
              </Button>
            </div>
          ) : notifications.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t("notifications.empty")}</p>
          ) : (
            <div className="divide-y divide-border">
              {notifications.map((notification) => (
                <button
                  key={notification.id}
                  type="button"
                  onClick={() => openNotification(notification)}
                  className={
                    "flex w-full gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/70 " +
                    (notification.read_at ? "bg-background" : "bg-primary/5")
                  }
                >
                  <span
                    className={
                      "mt-1.5 size-2 shrink-0 rounded-full " +
                      (notification.read_at ? "bg-transparent" : "bg-primary")
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">
                      {notificationTitle(notification.event_type, t)}
                    </span>
                    <span className="mt-0.5 block text-sm text-muted-foreground">
                      {notificationDescription(notification, t)}
                    </span>
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {formatNotificationTime(notification.created_at, lang)}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {desktopPermission === "default" ? (
          <div className="border-t border-border p-3">
            <Button variant="outline" size="sm" className="w-full" onClick={() => void enableDesktopNotifications()}>
              {t("notifications.enableDesktop")}
            </Button>
          </div>
        ) : desktopPermission === "denied" ? (
          <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
            {t("notifications.desktopDenied")}
          </p>
        ) : desktopPermission === "unsupported" ? (
          <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
            {t("notifications.desktopUnsupported")}
          </p>
        ) : (
          <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
            {t("notifications.desktopEnabled")}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
