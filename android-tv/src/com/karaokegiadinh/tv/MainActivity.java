package com.karaokegiadinh.tv;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {

    private static final String PREFS_NAME = "karaoke_tv_prefs";
    private static final String KEY_SERVER_URL = "server_url";
    private static final String DEFAULT_URL = "https://family-karaoke-box.onrender.com";

    private FrameLayout rootLayout;
    private WebView webView;
    private LinearLayout splashOverlay;
    private TextView splashStatus;
    private View customFullscreenView;
    private WebChromeClient.CustomViewCallback customViewCallback;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private long lastBackPressMs = 0L;
    private boolean pageLoadedSuccessfully = false;
    private int retryCount = 0;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Keep TV screen awake and immersive fullscreen during karaoke sessions
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        enterFullscreen();

        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(Color.parseColor("#111214"));

        // Main WebView
        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#111214"));
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        // Critical for Karaoke TV: allow YouTube autoplay with sound without requiring an OK click!
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        // Identify cleanly as Android TV so our server activates TV Lite GPU Mode automatically
        String defaultUa = settings.getUserAgentString();
        if (defaultUa != null && !defaultUa.contains("AndroidTV")) {
            settings.setUserAgentString(defaultUa + " AndroidTV KaraokeGiaDinhTV/2.0");
        }

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageLoadedSuccessfully = true;
                retryCount = 0;
                hideSplash();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) {
                    scheduleRetry();
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customFullscreenView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customFullscreenView = view;
                customViewCallback = callback;
                rootLayout.addView(view, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                ));
                enterFullscreen();
            }

            @Override
            public void onHideCustomView() {
                exitCustomFullscreenView();
            }
        });

        rootLayout.addView(webView);

        // Charcoal Splash Overlay (graceful experience while free Render wakes up)
        splashOverlay = buildSplashOverlay();
        rootLayout.addView(splashOverlay);

        setContentView(rootLayout);
        loadSavedUrl();
    }

    private LinearLayout buildSplashOverlay() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(Color.parseColor("#111214"));
        box.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        int pad = dp(32);
        box.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(this);
        title.setText("Karaoke Gia Đình");
        title.setTextColor(Color.parseColor("#F3F4F6"));
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 30);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setGravity(Gravity.CENTER);
        box.addView(title);

        ProgressBar spinner = new ProgressBar(this);
        LinearLayout.LayoutParams spParams = new LinearLayout.LayoutParams(dp(44), dp(44));
        spParams.topMargin = dp(20);
        spParams.bottomMargin = dp(16);
        spinner.setLayoutParams(spParams);
        box.addView(spinner);

        splashStatus = new TextView(this);
        splashStatus.setText("Đang kết nối phòng hát... (lần đầu có thể mất 20–40 giây)");
        splashStatus.setTextColor(Color.parseColor("#B4B9C2"));
        splashStatus.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        splashStatus.setGravity(Gravity.CENTER);
        box.addView(splashStatus);

        return box;
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()
        ));
    }

    private String getSavedUrl() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String saved = prefs.getString(KEY_SERVER_URL, DEFAULT_URL);
        if (saved == null || saved.trim().isEmpty()) return DEFAULT_URL;
        return saved.trim();
    }

    private void loadSavedUrl() {
        pageLoadedSuccessfully = false;
        showSplash("Đang kết nối phòng hát... (lần đầu có thể mất 20–40 giây)");
        webView.loadUrl(getSavedUrl());
    }

    private void showSplash(String message) {
        splashStatus.setText(message);
        splashOverlay.setVisibility(View.VISIBLE);
    }

    private void hideSplash() {
        handler.postDelayed(() -> {
            if (pageLoadedSuccessfully) {
                splashOverlay.setVisibility(View.GONE);
            }
        }, 450);
    }

    private void scheduleRetry() {
        retryCount++;
        showSplash("Đang chờ kết nối mạng hoặc đánh thức máy chủ... (thử lại lần " + retryCount + ")");
        handler.removeCallbacksAndMessages(null);
        handler.postDelayed(() -> {
            if (!isFinishing()) {
                webView.loadUrl(getSavedUrl());
            }
        }, 4000);
    }

    private void showServerSettingsDialog() {
        final EditText input = new EditText(this);
        input.setText(getSavedUrl());
        input.setSingleLine(true);

        new AlertDialog.Builder(this)
                .setTitle("Cài đặt Karaoke Gia Đình")
                .setMessage("Địa chỉ phòng hát (mặc định: Render online):")
                .setView(input)
                .setPositiveButton("Lưu & Mở lại", (dialog, which) -> {
                    String newUrl = input.getText().toString().trim();
                    if (!newUrl.isEmpty()) {
                        if (!newUrl.startsWith("http://") && !newUrl.startsWith("https://")) {
                            newUrl = "https://" + newUrl;
                        }
                        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                                .edit()
                                .putString(KEY_SERVER_URL, newUrl)
                                .apply();
                        loadSavedUrl();
                    }
                })
                .setNeutralButton("Tải lại TV", (dialog, which) -> loadSavedUrl())
                .setNegativeButton("Mặc định", (dialog, which) -> {
                    getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                            .edit()
                            .putString(KEY_SERVER_URL, DEFAULT_URL)
                            .apply();
                    loadSavedUrl();
                })
                .show();
    }

    private void exitCustomFullscreenView() {
        if (customFullscreenView != null) {
            rootLayout.removeView(customFullscreenView);
            customFullscreenView = null;
        }
        if (customViewCallback != null) {
            customViewCallback.onCustomViewHidden();
            customViewCallback = null;
        }
        enterFullscreen();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_MENU
                || keyCode == KeyEvent.KEYCODE_SETTINGS
                || keyCode == KeyEvent.KEYCODE_INFO) {
            showServerSettingsDialog();
            return true;
        }

        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (customFullscreenView != null) {
                exitCustomFullscreenView();
                return true;
            }
            long now = System.currentTimeMillis();
            if (now - lastBackPressMs < 2500L) {
                finish();
            } else {
                lastBackPressMs = now;
                Toast.makeText(
                        this,
                        "Nhấn Back thêm lần nữa để thoát (bấm Menu để đổi link phòng)",
                        Toast.LENGTH_SHORT
                ).show();
            }
            return true;
        }

        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onResume() {
        super.onResume();
        enterFullscreen();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (webView != null) {
            webView.loadUrl("about:blank");
            webView.destroy();
        }
        super.onDestroy();
    }

    @SuppressWarnings("deprecation")
    private void enterFullscreen() {
        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        );
    }
}
