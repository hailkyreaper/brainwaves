package com.brainwaves.tv;

import android.app.Activity;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

/** Shows the Brainwaves TV page full screen, and keeps the TV awake while it is open. */
public class MainActivity extends Activity {
  private static final String GAME_URL = "https://brainwaves-ndf9.onrender.com/";
  private static final int NAVY = 0xFF16233F;
  private static final int RETRY_MS = 4000;

  private final Handler handler = new Handler(Looper.getMainLooper());
  private final Runnable retry = this::load;
  private FrameLayout root;
  private WebView web;
  private TextView cover;
  private boolean failed;
  private int failures;
  private long lastBack;

  @Override protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    root = new FrameLayout(this);
    root.setBackgroundColor(NAVY);
    setContentView(root);
    cover = new TextView(this);
    cover.setBackgroundColor(NAVY);
    cover.setTextColor(0xFFF4EFE3);
    cover.setTextSize(22);
    cover.setGravity(Gravity.CENTER);
    addWeb();
    load();
  }

  private void addWeb() {
    root.removeAllViews();
    web = new WebView(this);
    web.setBackgroundColor(NAVY);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true); // remembers the room and the cards already played
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setUseWideViewPort(true);
    s.setLoadWithOverviewMode(true);
    s.setTextZoom(100); // the page sizes itself to the screen
    s.setUserAgentString(s.getUserAgentString() + " BrainwavesTV/1");
    web.setWebViewClient(new Client());
    ViewGroup.LayoutParams fill = new ViewGroup.LayoutParams(-1, -1);
    root.addView(web, fill);
    root.addView(cover, fill);
  }

  private void load() {
    handler.removeCallbacks(retry);
    failed = false;
    cover.setText(failures == 0 ? "Starting Brainwaves…"
        : "Waking up the game…\n\nThis can take a minute. If it never starts, check the TV's Wi-Fi.");
    cover.setVisibility(View.VISIBLE);
    web.loadUrl(GAME_URL);
  }

  private void fail() {
    if (failed) return;
    failed = true;
    failures++;
    cover.setVisibility(View.VISIBLE);
    handler.postDelayed(retry, RETRY_MS);
  }

  @Override public boolean dispatchKeyEvent(KeyEvent e) {
    int code = e.getKeyCode();
    boolean down = e.getAction() == KeyEvent.ACTION_DOWN;
    if (code == KeyEvent.KEYCODE_BACK) {
      if (down && e.getRepeatCount() == 0) {
        if (System.currentTimeMillis() - lastBack < 3000) finish();
        else {
          lastBack = System.currentTimeMillis();
          Toast.makeText(this, "Press Back again to leave the game", Toast.LENGTH_SHORT).show();
        }
      }
      return true;
    }
    if (code == KeyEvent.KEYCODE_DPAD_CENTER) { // the page listens for Enter
      e = new KeyEvent(e.getDownTime(), e.getEventTime(), e.getAction(), KeyEvent.KEYCODE_ENTER, e.getRepeatCount());
    }
    return super.dispatchKeyEvent(e);
  }

  @Override protected void onPause() { super.onPause(); web.onPause(); }
  @Override protected void onResume() { super.onResume(); web.onResume(); web.requestFocus(); }
  @Override protected void onDestroy() {
    handler.removeCallbacksAndMessages(null);
    root.removeAllViews();
    web.destroy();
    super.onDestroy();
  }

  private class Client extends WebViewClient {
    @Override public void onPageFinished(WebView v, String u) {
      if (failed) return;
      failures = 0;
      cover.setVisibility(View.GONE);
      web.requestFocus();
    }
    @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
      if (r.isForMainFrame()) fail();
    }
    @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse res) {
      if (r.isForMainFrame()) fail();
    }
    @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
      // Stay on the game's own site.
      return !Uri.parse(GAME_URL).getHost().equals(r.getUrl().getHost());
    }
    @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
      // The stick ran low on memory: start the page again. It rejoins the same room.
      v.destroy();
      addWeb();
      failures = 0;
      load();
      return true;
    }
  }
}
