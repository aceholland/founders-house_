package org.guideagent.web;

import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    // Only explicit native plugin actions can leave the WebView. Capacitor's
    // general-purpose client would launch an external intent for these URLs.
    private static boolean block(Uri uri) {
        return !"https".equals(uri.getScheme()) || !"localhost".equals(uri.getHost())
            || uri.getUserInfo() != null || uri.getPort() != -1;
    }

    @Override
    protected void load() {
        registerPlugin(FaceVaultPlugin.class);
        registerPlugin(RiriControlPlugin.class);
        registerPlugin(RiriBankPlugin.class);
        registerPlugin(RiriScreenPlugin.class);
        registerPlugin(RiriCaptionPlugin.class);
        registerPlugin(VoiceCheckPlugin.class);
        registerPlugin(RiriDepthPlugin.class);
        registerPlugin(RiriActionsPlugin.class);
        registerPlugin(RiriListenPlugin.class);
        registerPlugin(RiriUpdatesPlugin.class);
        registerPlugin(RiriErrandsPlugin.class);
        registerPlugin(RiriReasonPlugin.class);
        super.load();
        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return block(request.getUrl());
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return block(Uri.parse(url));
            }
        });
    }
}

