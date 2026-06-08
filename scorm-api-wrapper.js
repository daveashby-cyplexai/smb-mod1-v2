// ============================================================
// SCORM 1.2 API WRAPPER — CyplexAI Course Engine
// Handles all communication with the LMS
// ============================================================

var ScormAPI = (function () {
  "use strict";

  var _api = null;
  var _initialized = false;
  var _terminated = false;
  var _findAttempts = 0;
  var _maxAttempts = 500;

  // ----------------------------------------------------------
  // FIND THE SCORM API
  // The LMS injects an "API" object into the window hierarchy.
  // We search up the parent/opener chain to locate it.
  // ----------------------------------------------------------
  function _findAPI(win) {
    while (win.API == null && win.parent != null && win.parent !== win) {
      _findAttempts++;
      if (_findAttempts > _maxAttempts) {
        console.error("[SCORM] API search exceeded max attempts.");
        return null;
      }
      win = win.parent;
    }
    return win.API || null;
  }

  function _getAPI() {
    if (_api != null) return _api;

    // Search parent windows
    if (window.parent && window.parent !== window) {
      _api = _findAPI(window.parent);
    }

    // Search opener windows (popup scenario)
    if (_api == null && window.opener != null) {
      _api = _findAPI(window.opener);
    }

    // Fallback: check top-level
    if (_api == null && window.top && window.top.API) {
      _api = window.top.API;
    }

    if (_api == null) {
      console.warn("[SCORM] Could not find SCORM 1.2 API. Running in standalone mode.");
    }

    return _api;
  }

  // ----------------------------------------------------------
  // CORE SCORM FUNCTIONS
  // ----------------------------------------------------------
  function initialize() {
    if (_initialized) return true;

    var api = _getAPI();
    if (api == null) {
      // No LMS detected: run in standalone mode (no tracking)
      _initialized = false;
      return false;
    }

    var result = api.LMSInitialize("");
    if (result === "true" || result === true) {
      _initialized = true;
      console.log("[SCORM] LMSInitialize succeeded.");
      return true;
    } else {
      var err = api.LMSGetLastError();
      console.error("[SCORM] LMSInitialize failed. Error: " + err);
      return false;
    }
  }

  function terminate() {
    if (!_initialized || _terminated) return true;

    var api = _getAPI();
    if (api == null) return false;

    // Commit any pending data before finishing
    commit();

    var result = api.LMSFinish("");
    if (result === "true" || result === true) {
      _terminated = true;
      console.log("[SCORM] LMSFinish succeeded.");
      return true;
    } else {
      var err = api.LMSGetLastError();
      console.error("[SCORM] LMSFinish failed. Error: " + err);
      return false;
    }
  }

  function getValue(element) {
    if (!_initialized) return "";

    var api = _getAPI();
    if (api == null) return "";

    var value = api.LMSGetValue(element);
    var err = api.LMSGetLastError();
    if (err !== "0" && err !== 0) {
      console.warn("[SCORM] LMSGetValue('" + element + "') error: " + err);
    }
    return value;
  }

  function setValue(element, value) {
    if (!_initialized) return false;

    var api = _getAPI();
    if (api == null) return false;

    var result = api.LMSSetValue(element, String(value));
    if (result === "true" || result === true) {
      return true;
    } else {
      var err = api.LMSGetLastError();
      console.warn("[SCORM] LMSSetValue('" + element + "', '" + value + "') error: " + err);
      return false;
    }
  }

  function commit() {
    if (!_initialized) return false;

    var api = _getAPI();
    if (api == null) return false;

    var result = api.LMSCommit("");
    return result === "true" || result === true;
  }

  // ----------------------------------------------------------
  // CONVENIENCE FUNCTIONS
  // ----------------------------------------------------------

  // Lesson Status: "not attempted", "incomplete", "completed", "passed", "failed"
  function getLessonStatus() {
    return getValue("cmi.core.lesson_status");
  }

  function setLessonStatus(status) {
    return setValue("cmi.core.lesson_status", status);
  }

  // Score (0-100)
  function getScore() {
    return getValue("cmi.core.score.raw");
  }

  function setScore(score, min, max) {
    var success = true;
    success = setValue("cmi.core.score.raw", score) && success;
    if (min !== undefined) success = setValue("cmi.core.score.min", min) && success;
    if (max !== undefined) success = setValue("cmi.core.score.max", max) && success;
    return success;
  }

  // Lesson Location (bookmark: string up to 255 chars)
  function getLessonLocation() {
    return getValue("cmi.core.lesson_location");
  }

  function setLessonLocation(location) {
    return setValue("cmi.core.lesson_location", location);
  }

  // Suspend Data (up to 4096 chars of custom data)
  function getSuspendData() {
    return getValue("cmi.suspend_data");
  }

  function setSuspendData(data) {
    return setValue("cmi.suspend_data", data);
  }

  // Session Time (format: HHHH:MM:SS.SS)
  function setSessionTime(timeStr) {
    return setValue("cmi.core.session_time", timeStr);
  }

  // Student Name
  function getStudentName() {
    return getValue("cmi.core.student_name");
  }

  // Student ID
  function getStudentId() {
    return getValue("cmi.core.student_id");
  }

  // Total Time (read only, cumulative across sessions)
  function getTotalTime() {
    return getValue("cmi.core.total_time");
  }

  // ----------------------------------------------------------
  // UTILITY: Format seconds into SCORM time string
  // ----------------------------------------------------------
  function formatTime(totalSeconds) {
    var hours = Math.floor(totalSeconds / 3600);
    var minutes = Math.floor((totalSeconds % 3600) / 60);
    var seconds = Math.floor(totalSeconds % 60);

    var h = String(hours).padStart(4, "0");
    var m = String(minutes).padStart(2, "0");
    var s = String(seconds).padStart(2, "0");

    return h + ":" + m + ":" + s;
  }

  // ----------------------------------------------------------
  // PUBLIC API
  // ----------------------------------------------------------
  return {
    initialize: initialize,
    terminate: terminate,
    getValue: getValue,
    setValue: setValue,
    commit: commit,
    getLessonStatus: getLessonStatus,
    setLessonStatus: setLessonStatus,
    getScore: getScore,
    setScore: setScore,
    getLessonLocation: getLessonLocation,
    setLessonLocation: setLessonLocation,
    getSuspendData: getSuspendData,
    setSuspendData: setSuspendData,
    setSessionTime: setSessionTime,
    getStudentName: getStudentName,
    getStudentId: getStudentId,
    getTotalTime: getTotalTime,
    formatTime: formatTime,
    isInitialized: function () { return _initialized; },
    isTerminated: function () { return _terminated; },
    isAvailable: function () { return _getAPI() != null; }
  };
})();
