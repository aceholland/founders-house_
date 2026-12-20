package org.guideagent.web;

import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.PowerManager;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import java.util.*;

/** Live only. The listener retains opaque handles to new, authorised posts.
 * It never requests an initial snapshot or opens an inbox. Text is inspected
 * only on an explicit request, after rechecking access, age and the lock. */
public final class RiriNotificationService extends NotificationListenerService {
    static RiriNotificationService current;
    static int revision;
    static Runnable invalidate;
    private final Map<String, Handle> handles = new LinkedHashMap<>();

    static class Handle {
        final String id = UUID.randomUUID().toString(), key, source;
        final long at;
        Handle(StatusBarNotification post) {
            key = post.getKey(); source = post.getPackageName(); at = post.getPostTime();
        }
    }
    static class Item {
        final Handle handle;
        final String sender, text;
        Item(Handle handle, String sender, String text) {
            this.handle = handle; this.sender = sender; this.text = text;
        }
    }

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("riri-updates", MODE_PRIVATE); }
    static boolean unlocked(Context c) {
        return c.getSystemService(PowerManager.class).isInteractive() &&
                !c.getSystemService(KeyguardManager.class).isKeyguardLocked();
    }
    static boolean granted(Context c) {
        if (android.os.Build.VERSION.SDK_INT < 27) return current != null;
        return c.getSystemService(NotificationManager.class).isNotificationListenerAccessGranted(
                new ComponentName(c, RiriNotificationService.class));
    }
    static boolean allowed(Context c, String source, long posted) {
        final long enabled = prefs(c).getLong("allow." + source, 0L);
        return enabled > 0 && UpdatePrivacy.eligible(unlocked(c), enabled, posted, System.currentTimeMillis());
    }
    boolean contains(String id) {
        for (Handle h : handles.values()) if (h.id.equals(id)) return allowed(this,h.source,h.at);
        return false;
    }
    static boolean quiet(Context c) {
        Calendar clock = Calendar.getInstance();
        return UpdatePrivacy.quiet(clock.get(Calendar.HOUR_OF_DAY) * 60 + clock.get(Calendar.MINUTE),
                prefs(c).getInt("from", 1320), prefs(c).getInt("until", 420));
    }

    @Override public void onListenerConnected() { current = this; revision++; }
    @Override public void onListenerDisconnected() {
        if (current == this) {
            current = null;
            revision++;
            handles.clear();
            if (invalidate != null) invalidate.run();
            if (!granted(this)) disable(this);
        }
    }
    @Override public void onDestroy() { onListenerDisconnected(); super.onDestroy(); }
    static void disable(Context context) {
        revision++;
        prefs(context).edit().clear().apply();
        RiriDigestReminder.cancel(context);
        if (current != null) current.handles.clear();
        if (invalidate != null) invalidate.run();
    }
    static void removeSource(String source) {
        revision++;
        if (current != null) current.handles.values().removeIf(h -> h.source.equals(source));
        if (invalidate != null) invalidate.run();
    }

    private boolean eligible(StatusBarNotification post) {
        if (!android.os.Process.myUserHandle().equals(post.getUser()) || post.isOngoing() ||
                !allowed(this, post.getPackageName(), post.getPostTime())) return false;
        Notification n = post.getNotification();
        return n.visibility != Notification.VISIBILITY_SECRET && (n.flags & Notification.FLAG_GROUP_SUMMARY) == 0 &&
                !Notification.CATEGORY_CALL.equals(n.category) && !Notification.CATEGORY_TRANSPORT.equals(n.category);
    }
    @Override public void onNotificationPosted(StatusBarNotification post) {
        if (post == null || current != this) return;
        if (handles.remove(post.getKey()) != null) { revision++; if (invalidate != null) invalidate.run(); }
        if (!eligible(post)) return;
        if (handles.size() >= 80) {
            handles.remove(handles.keySet().iterator().next());
            if (invalidate != null) invalidate.run();
        }
        handles.put(post.getKey(), new Handle(post));
        revision++;
    }
    @Override public void onNotificationRemoved(StatusBarNotification post) {
        if (current == this && post != null && handles.remove(post.getKey()) != null) { revision++; if (invalidate != null) invalidate.run(); }
    }

    // Request *only* known post-approval keys, never getActiveNotifications() without a filter.
    List<Item> read(String id, String sender) {
        List<Item> result = new ArrayList<>();
        if (current != this || !granted(this) || !unlocked(this)) return result;
        List<String> keys = new ArrayList<>();
        for (Handle h : handles.values()) {
            if ((id == null || h.id.equals(id)) && allowed(this, h.source, h.at)) keys.add(h.key);
        }
        if (keys.isEmpty()) return result;
        StatusBarNotification[] posts = getActiveNotifications(keys.toArray(new String[0]));
        if (posts == null) return result;
        for (StatusBarNotification post : posts) {
            Handle h = handles.get(post.getKey());
            if (h == null || !keys.contains(h.key) || post.getPostTime() != h.at || !h.source.equals(post.getPackageName())) continue;
            Notification n = post.getNotification();
            if (n.extras == null || !eligible(post)) continue;
            CharSequence title = n.extras.getCharSequence(Notification.EXTRA_TITLE);
            CharSequence text = n.extras.getCharSequence(Notification.EXTRA_TEXT);
            CharSequence big = n.extras.getCharSequence(Notification.EXTRA_BIG_TEXT);
            if (title == null || text == null || (big != null && !big.toString().contentEquals(text))) continue;
            if (UpdatePrivacy.matches(title.toString(), text.toString(), sender))
                result.add(new Item(h, title.toString(), text.toString()));
        }
        result.sort((a,b) -> Long.compare(b.handle.at, a.handle.at));
        return result;
    }
}
