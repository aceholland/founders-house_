package org.guideagent.web;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

public final class RiriWidget extends AppWidgetProvider {
    static Intent launch(Context context, String route) {
        return new Intent(context, MainActivity.class).setAction("org.guideagent.web.riri53."+route)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    }
    static PendingIntent shortcut(Context context, String route) {
        return PendingIntent.getActivity(context, 0, launch(context,route),
            PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
    @Override public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        RemoteViews view = new RemoteViews(context.getPackageName(), R.layout.riri_widget);
        view.setOnClickPendingIntent(R.id.riri_see,shortcut(context,"see"));
        view.setOnClickPendingIntent(R.id.riri_talk,shortcut(context,"talk"));
        view.setOnClickPendingIntent(R.id.riri_ask,shortcut(context,"assistant"));
        manager.updateAppWidget(ids,view);
    }
}
