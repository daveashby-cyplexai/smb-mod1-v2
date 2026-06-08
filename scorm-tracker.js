// ============================================================
// SCORM INTEGRATION LAYER — CyplexAI Course Engine
// Bridges course engine state to SCORM API tracking
//
// This module manages:
//   - Session initialization and restoration
//   - Lesson progress tracking (per lesson)
//   - Quiz score reporting
//   - Bookmark save/restore (lesson + scroll position)
//   - Session time tracking
//   - Periodic auto-commit
//   - Graceful exit handling
// ============================================================

var ScormTracker = (function () {
  "use strict";

  // ----------------------------------------------------------
  // STATE
  // ----------------------------------------------------------
  var _sessionStartTime = null;
  var _commitInterval = null;
  var _commitIntervalMs = 60000; // Auto-commit every 60 seconds
  var _isActive = false;

  // Course state stored in suspend_data as JSON
  var _courseState = {
    version: 1,
    playerName: "",
    currentLesson: 0,
    lessonsCompleted: [],       // Array of completed lesson indices
    lessonsUnlocked: 0,         // Highest unlocked lesson index
    quizScores: {},             // { lessonId: { score: N, total: N, answers: {} } }
    scrollPositions: {},        // { lessonIndex: pixelPosition }
    totalTimeSeconds: 0,        // Cumulative time across sessions
    badgesEarned: [],           // Array of badge identifiers
    termsAccepted: false,
    lastUpdated: null
  };

  // ----------------------------------------------------------
  // INITIALIZATION
  // ----------------------------------------------------------
  function init() {
    // Attempt SCORM connection
    var connected = ScormAPI.initialize();

    if (!connected) {
      console.log("[ScormTracker] No LMS detected. Running in standalone mode.");
      _isActive = false;
      return { connected: false, restored: false, state: _courseState };
    }

    _isActive = true;
    _sessionStartTime = Date.now();

    // Set initial status if this is a fresh attempt
    var status = ScormAPI.getLessonStatus();
    if (status === "" || status === "not attempted") {
      ScormAPI.setLessonStatus("incomplete");
      ScormAPI.commit();
    }

    // Restore saved state
    var restored = _restoreState();

    // Start auto-commit timer
    _startAutoCommit();

    // Handle page unload
    window.addEventListener("beforeunload", _handleExit);
    window.addEventListener("unload", _handleExit);

    // Pull LMS student name if available and no player name set
    if (!_courseState.playerName) {
      var lmsName = ScormAPI.getStudentName();
      if (lmsName && lmsName.trim() !== "") {
        // LMS returns "Last, First" format typically
        var parts = lmsName.split(",");
        if (parts.length > 1) {
          _courseState.playerName = parts[1].trim();
        } else {
          _courseState.playerName = lmsName.trim();
        }
      }
    }

    return {
      connected: true,
      restored: restored,
      state: Object.assign({}, _courseState)
    };
  }

  // ----------------------------------------------------------
  // STATE PERSISTENCE (via cmi.suspend_data)
  // ----------------------------------------------------------
  function _restoreState() {
    try {
      var raw = ScormAPI.getSuspendData();
      if (raw && raw.trim() !== "") {
        var parsed = JSON.parse(raw);
        // Merge with defaults to handle version upgrades
        _courseState = Object.assign({}, _courseState, parsed);
        console.log("[ScormTracker] State restored from LMS.", _courseState);
        return true;
      }
    } catch (e) {
      console.warn("[ScormTracker] Could not parse suspend_data:", e);
    }
    return false;
  }

  function _saveState() {
    if (!_isActive) return false;

    _courseState.lastUpdated = new Date().toISOString();

    try {
      var json = JSON.stringify(_courseState);

      // SCORM 1.2 suspend_data limit is 4096 chars
      if (json.length > 4000) {
        console.warn("[ScormTracker] suspend_data approaching 4096 char limit (" + json.length + " chars).");
        // Trim scroll positions if needed (least critical data)
        if (json.length > 4090) {
          _courseState.scrollPositions = {};
          json = JSON.stringify(_courseState);
        }
      }

      ScormAPI.setSuspendData(json);
      return true;
    } catch (e) {
      console.error("[ScormTracker] Failed to save state:", e);
      return false;
    }
  }

  // ----------------------------------------------------------
  // BOOKMARK (cmi.core.lesson_location)
  // Stores current lesson index for quick resume
  // ----------------------------------------------------------
  function _updateBookmark() {
    if (!_isActive) return;
    ScormAPI.setLessonLocation(String(_courseState.currentLesson));
  }

  // ----------------------------------------------------------
  // LESSON TRACKING
  // ----------------------------------------------------------
  function setCurrentLesson(lessonIndex) {
    _courseState.currentLesson = lessonIndex;
    _updateBookmark();
    _saveState();
  }

  function completeLesson(lessonIndex) {
    if (_courseState.lessonsCompleted.indexOf(lessonIndex) === -1) {
      _courseState.lessonsCompleted.push(lessonIndex);
      _courseState.lessonsCompleted.sort(function (a, b) { return a - b; });
    }
    _saveState();
    _commitNow();
  }

  function unlockLesson(lessonIndex) {
    if (lessonIndex > _courseState.lessonsUnlocked) {
      _courseState.lessonsUnlocked = lessonIndex;
      _saveState();
    }
  }

  function saveScrollPosition(lessonIndex, position) {
    _courseState.scrollPositions[lessonIndex] = position;
    // Don't commit on every scroll, let auto-commit handle it
  }

  // ----------------------------------------------------------
  // QUIZ SCORE TRACKING
  // ----------------------------------------------------------
  function recordQuizScore(lessonId, score, total, answers) {
    _courseState.quizScores[lessonId] = {
      score: score,
      total: total,
      answers: answers || {},
      timestamp: new Date().toISOString()
    };

    // Calculate aggregate score across all quizzes
    var totalScore = 0;
    var totalPossible = 0;
    var quizIds = Object.keys(_courseState.quizScores);
    for (var i = 0; i < quizIds.length; i++) {
      var q = _courseState.quizScores[quizIds[i]];
      totalScore += q.score;
      totalPossible += q.total;
    }

    // Report aggregate score to LMS (0-100 scale)
    if (totalPossible > 0) {
      var pct = Math.round((totalScore / totalPossible) * 100);
      ScormAPI.setScore(pct, 0, 100);
    }

    _saveState();
    _commitNow();
  }

  // ----------------------------------------------------------
  // BADGE TRACKING
  // ----------------------------------------------------------
  function earnBadge(badgeId) {
    if (_courseState.badgesEarned.indexOf(badgeId) === -1) {
      _courseState.badgesEarned.push(badgeId);
      _saveState();
    }
  }

  // ----------------------------------------------------------
  // PLAYER NAME
  // ----------------------------------------------------------
  function setPlayerName(name) {
    _courseState.playerName = name;
    _saveState();
  }

  function getPlayerName() {
    return _courseState.playerName;
  }

  // ----------------------------------------------------------
  // TERMS OF USE
  // ----------------------------------------------------------
  function acceptTerms() {
    _courseState.termsAccepted = true;
    _saveState();
  }

  // ----------------------------------------------------------
  // COURSE COMPLETION
  // ----------------------------------------------------------
  function completeCourse(totalLessons) {
    if (!_isActive) return;

    // Verify all lessons are actually completed
    if (_courseState.lessonsCompleted.length >= totalLessons) {
      // Determine pass/fail based on quiz scores
      var totalScore = 0;
      var totalPossible = 0;
      var quizIds = Object.keys(_courseState.quizScores);
      for (var i = 0; i < quizIds.length; i++) {
        var q = _courseState.quizScores[quizIds[i]];
        totalScore += q.score;
        totalPossible += q.total;
      }

      if (totalPossible > 0) {
        var pct = Math.round((totalScore / totalPossible) * 100);
        ScormAPI.setScore(pct, 0, 100);
        // Pass threshold: 70%
        ScormAPI.setLessonStatus(pct >= 70 ? "passed" : "failed");
      } else {
        // No quizzes: mark as completed
        ScormAPI.setLessonStatus("completed");
      }

      _saveState();
      _commitNow();
    }
  }

  // ----------------------------------------------------------
  // SESSION TIME TRACKING
  // ----------------------------------------------------------
  function _getSessionSeconds() {
    if (!_sessionStartTime) return 0;
    return Math.floor((Date.now() - _sessionStartTime) / 1000);
  }

  function _reportSessionTime() {
    if (!_isActive) return;
    var seconds = _getSessionSeconds();
    if (seconds > 0) {
      ScormAPI.setSessionTime(ScormAPI.formatTime(seconds));
      _courseState.totalTimeSeconds += seconds;
    }
  }

  // ----------------------------------------------------------
  // AUTO-COMMIT
  // ----------------------------------------------------------
  function _startAutoCommit() {
    if (_commitInterval) clearInterval(_commitInterval);
    _commitInterval = setInterval(function () {
      _saveState();
      ScormAPI.commit();
    }, _commitIntervalMs);
  }

  function _commitNow() {
    if (!_isActive) return;
    ScormAPI.commit();
  }

  // ----------------------------------------------------------
  // EXIT HANDLING
  // ----------------------------------------------------------
  var _hasExited = false;

  function _handleExit() {
    if (_hasExited) return;
    _hasExited = true;

    if (_commitInterval) clearInterval(_commitInterval);

    if (_isActive) {
      _reportSessionTime();
      _saveState();
      ScormAPI.commit();
      ScormAPI.terminate();
    }
  }

  // ----------------------------------------------------------
  // GET FULL STATE (for React bridge)
  // ----------------------------------------------------------
  function getState() {
    return Object.assign({}, _courseState);
  }

  // Get the bookmark (lesson to resume from)
  function getBookmark() {
    if (!_isActive) return 0;

    var loc = ScormAPI.getLessonLocation();
    if (loc && loc.trim() !== "") {
      var idx = parseInt(loc, 10);
      if (!isNaN(idx)) return idx;
    }
    return _courseState.currentLesson || 0;
  }

  // ----------------------------------------------------------
  // PUBLIC API
  // ----------------------------------------------------------
  return {
    init: init,
    getState: getState,
    getBookmark: getBookmark,

    // Lesson tracking
    setCurrentLesson: setCurrentLesson,
    completeLesson: completeLesson,
    unlockLesson: unlockLesson,
    saveScrollPosition: saveScrollPosition,

    // Quiz tracking
    recordQuizScore: recordQuizScore,

    // Badge tracking
    earnBadge: earnBadge,

    // Player info
    setPlayerName: setPlayerName,
    getPlayerName: getPlayerName,

    // Terms
    acceptTerms: acceptTerms,

    // Course completion
    completeCourse: completeCourse,

    // Manual commit
    commit: _commitNow,

    // Check if connected to LMS
    isActive: function () { return _isActive; }
  };
})();
