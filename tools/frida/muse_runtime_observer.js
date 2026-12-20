'use strict';

Java.perform(function () {
  const now = function () { return new Date().toISOString(); };
  const safe = function (value) {
    try { return String(value).slice(0, 180); } catch (_) { return '[unavailable]'; }
  };
  const emit = function (kind, details) {
    send({ source: 'muse-android-observer', kind: kind, at: now(), details: details || {} });
  };

  emit('observer_attached', { process: Process.name, arch: Process.arch });

  try {
    const Activity = Java.use('android.app.Activity');
    const onResume = Activity.onResume.overload();
    onResume.implementation = function () {
      emit('activity_resumed', { activityClass: safe(this.getClass().getName()) });
      return onResume.call(this);
    };
    const onPause = Activity.onPause.overload();
    onPause.implementation = function () {
      emit('activity_paused', { activityClass: safe(this.getClass().getName()) });
      return onPause.call(this);
    };
  } catch (error) {
    emit('hook_unavailable', { api: 'Activity lifecycle', error: safe(error) });
  }

  try {
    const AudioRecord = Java.use('android.media.AudioRecord');
    const start = AudioRecord.startRecording.overload();
    start.implementation = function () {
      emit('microphone_capture_started', {});
      return start.call(this);
    };
    const stop = AudioRecord.stop.overload();
    stop.implementation = function () {
      emit('microphone_capture_stopped', {});
      return stop.call(this);
    };
  } catch (error) {
    emit('hook_unavailable', { api: 'AudioRecord', error: safe(error) });
  }

  try {
    const AudioTrack = Java.use('android.media.AudioTrack');
    const play = AudioTrack.play.overload();
    play.implementation = function () {
      emit('audio_playback_started', {});
      return play.call(this);
    };
    const pause = AudioTrack.pause.overload();
    pause.implementation = function () {
      emit('audio_playback_paused', {});
      return pause.call(this);
    };
    const stop = AudioTrack.stop.overload();
    stop.implementation = function () {
      emit('audio_playback_stopped', {});
      return stop.call(this);
    };
  } catch (error) {
    emit('hook_unavailable', { api: 'AudioTrack', error: safe(error) });
  }

  try {
    const WebView = Java.use('android.webkit.WebView');
    const Uri = Java.use('android.net.Uri');
    const loadUrl = WebView.loadUrl.overload('java.lang.String');
    loadUrl.implementation = function (url) {
      let origin = 'unknown';
      try {
        const parsed = Uri.parse(url);
        origin = safe(parsed.getScheme()) + '://' + safe(parsed.getHost());
      } catch (_) {}
      emit('webview_navigation', { origin: origin });
      return loadUrl.call(this, url);
    };
  } catch (error) {
    emit('hook_unavailable', { api: 'WebView.loadUrl', error: safe(error) });
  }

  emit('observer_ready', { dataCollection: 'lifecycle/audio-origin metadata only' });
});
