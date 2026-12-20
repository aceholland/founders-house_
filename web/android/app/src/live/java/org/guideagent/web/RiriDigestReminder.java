package org.guideagent.web;

import android.app.*;
import android.content.*;
import java.util.Calendar;

/** Inexact, opt-in reminder. No background read, spoken content or personal details. */
public final class RiriDigestReminder extends BroadcastReceiver {
    private static final String CHANNEL = "riri_daily_updates";
    private static final int ID = 718;
    private static PendingIntent alarm(Context context) {
        return PendingIntent.getBroadcast(context, ID, new Intent(context, RiriDigestReminder.class), PendingIntent.FLAG_IMMUTABLE);
    }
    static void cancel(Context context) {
        context.getSystemService(AlarmManager.class).cancel(alarm(context));
        context.getSystemService(NotificationManager.class).cancel(ID);
    }
    static void schedule(Context c) {
        cancel(c);
        int at = RiriNotificationService.prefs(c).getInt("daily", -1);
        if (at < 0) return;
        Calendar next = Calendar.getInstance();
        next.set(Calendar.HOUR_OF_DAY, at / 60);
        next.set(Calendar.MINUTE, at % 60);
        next.set(Calendar.SECOND, 0);
        if (next.getTimeInMillis() <= System.currentTimeMillis()) next.add(Calendar.DAY_OF_YEAR, 1);
        c.getSystemService(AlarmManager.class).set(AlarmManager.RTC_WAKEUP, next.getTimeInMillis(), alarm(c));
    }
    @Override public void onReceive(Context c, Intent i) {
        if (RiriNotificationService.prefs(c).getInt("daily", -1) < 0 || !RiriNotificationService.granted(c)) return;
        schedule(c);
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (!nm.areNotificationsEnabled() || RiriNotificationService.quiet(c) || !RiriNotificationService.unlocked(c)) return;
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, "Daily updates reminder", NotificationManager.IMPORTANCE_LOW));
        nm.notify(ID, new Notification.Builder(c, CHANNEL).setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle("Riri · Daily digest").setContentText("Open Riri to check your chosen sources.")
                .setVisibility(Notification.VISIBILITY_SECRET).setAutoCancel(true)
                .setContentIntent(RiriWidget.shortcut(c,"updates")).build());
    }
}
