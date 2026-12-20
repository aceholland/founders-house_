package org.guideagent.web;

import android.os.Build;
import android.service.quicksettings.TileService;

// An optional Android shortcut. Opening See never grants camera permission.
public final class RiriTile extends TileService {
    @Override public void onClick() {
        super.onClick();
        if (isLocked()) unlockAndRun(this::showSee);
        else showSee();
    }
    private void showSee() {
        if (Build.VERSION.SDK_INT >= 34) startActivityAndCollapse(RiriWidget.shortcut(this,"see"));
        else startActivityAndCollapse(RiriWidget.launch(this,"see"));
    }
}
