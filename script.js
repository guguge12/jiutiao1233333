document.addEventListener('DOMContentLoaded', function () {
  const scrollToTopBtn = document.querySelector('.scroll-to-top');

  function checkScroll() {
    if (window.scrollY > 200) {
      scrollToTopBtn.classList.add('visible');
    } else {
      scrollToTopBtn.classList.remove('visible');
    }
  }

  function scrollToTop() {
    window.scrollTo({
      top: 0,
      behavior: 'smooth'
    });
  }

  window.addEventListener('scroll', checkScroll);
  scrollToTopBtn.addEventListener('click', scrollToTop);

  // ========================
  // 手势识别控制功能
  // ========================

  // 获取DOM元素
  const gesturePanel = document.getElementById('gesturePanel');
  const gestureToggleBtn = document.getElementById('gestureToggleBtn');
  const gestureCloseBtn = document.getElementById('gestureCloseBtn');
  const startGestureBtn = document.getElementById('startGestureBtn');
  const stopGestureBtn = document.getElementById('stopGestureBtn');
  const handStatus = document.getElementById('handStatus');
  const gestureCount = document.getElementById('gestureCount');
  const detectionIndicator = document.getElementById('detectionIndicator');
  const cameraOverlay = document.getElementById('cameraOverlay');
  const gestureVideo = document.getElementById('gestureVideo');
  const gestureCanvas = document.getElementById('gestureCanvas');

  // 滚动反馈元素
  let scrollFeedback = document.querySelector('.scroll-feedback');
  if (!scrollFeedback) {
    scrollFeedback = document.createElement('div');
    scrollFeedback.className = 'scroll-feedback';
    scrollFeedback.id = 'scrollFeedback';
    document.body.appendChild(scrollFeedback);
  }

  // 手势控制器实例
  let gestureController = null;
  let isGestureActive = false;

  // 显示滚动反馈
  function showScrollFeedback(direction) {
    scrollFeedback.textContent = direction === 'up' ? '↑ 向上滚动' : '↓ 向下滚动';
    scrollFeedback.className = 'scroll-feedback show ' + direction;

    setTimeout(() => {
      scrollFeedback.classList.remove('show');
    }, 300);
  }

  // 更新手部状态显示
  let currentGestureType = null;

  function updateHandStatus(detected, gesture) {
    if (detected) {
      detectionIndicator.classList.add('active');

      // 根据手势类型显示不同状态
      if (gesture === 'open') {
        handStatus.textContent = '手掌张开 ✋';
        handStatus.classList.add('detected');
        handStatus.style.color = '#44cc44';
        currentGestureType = 'open';
      } else if (gesture === 'fist') {
        handStatus.textContent = '握拳 ✊';
        handStatus.classList.add('detected');
        handStatus.style.color = '#ff8800';
        currentGestureType = 'fist';
      } else {
        handStatus.textContent = '检测中...';
        handStatus.classList.remove('detected');
        handStatus.style.color = '#667eea';
        currentGestureType = null;
      }
    } else {
      handStatus.textContent = '未检测';
      handStatus.classList.remove('detected');
      handStatus.style.color = '#667eea';
      detectionIndicator.classList.remove('active');
      currentGestureType = null;
    }
  }

  // 更新手势次数
  function updateGestureCount(count) {
    gestureCount.textContent = count;
  }

  // 切换控制面板显示
  function togglePanel() {
    gesturePanel.classList.toggle('show');
  }

  // 关闭控制面板
  function closePanel() {
    gesturePanel.classList.remove('show');
  }

  // 初始化手势控制器
  async function initGestureController() {
    try {
      // 创建手势控制器实例
      gestureController = new GestureController({
        // 配置参数 - 连续滚动模式
        cameraWidth: 640,
        cameraHeight: 480,
        scrollSensitivity: 1.5,          // 滚动灵敏度
        minScrollDelta: 3,              // 最小滚动增量
        scrollSmoothing: 0.4,           // 平滑系数
        maxScrollPerFrame: 25,           // 单帧最大滚动

        // 连续滚动回调
        onScroll: function (data) {
          // 根据手势类型和方向执行滚动
          // ✋ 张开手掌：向上滑动 = 向上滚动
          // ✊ 握拳：向下滑动 = 向下滚动
          const scrollAmount = Math.abs(data.delta);

          if (data.direction === 'down') {
            // 向下滚动
            window.scrollBy({
              top: scrollAmount,
              behavior: 'auto'
            });
          } else {
            // 向上滚动
            window.scrollBy({
              top: -scrollAmount,
              behavior: 'auto'
            });
          }

          // 更新手势计数
          updateGestureCount(data.count);

          // 显示滚动反馈
          showScrollFeedback(data.direction);
        },

        // 状态变化回调
        onStatusChange: function (status) {
          console.log('手势状态:', status);
          switch (status) {
            case 'active':
              cameraOverlay.classList.add('hidden');
              startGestureBtn.style.display = 'none';
              stopGestureBtn.style.display = 'flex';
              break;
            case 'stopped':
            case 'permission_denied':
            case 'no_camera':
            case 'error':
              cameraOverlay.classList.remove('hidden');
              startGestureBtn.style.display = 'flex';
              stopGestureBtn.style.display = 'none';
              updateHandStatus(false);
              break;
          }
        },

        // 错误处理回调
        onError: function (error) {
          console.error('手势识别错误:', error);
          let message = '手势识别发生错误';
          if (error.name === 'NotAllowedError') {
            message = '请允许摄像头权限以使用手势控制';
          } else if (error.name === 'NotFoundError') {
            message = '未检测到摄像头设备';
          }
          showToast(message);
        }
      });

      // 初始化
      const initialized = await gestureController.init(gestureVideo, gestureCanvas);
      if (!initialized) {
        showToast('手势控制器初始化失败');
        return false;
      }

      return true;
    } catch (error) {
      console.error('初始化手势控制器失败:', error);
      showToast('初始化手势控制器失败');
      return false;
    }
  }

  // 启动手势识别
  async function startGestureRecognition() {
    if (!gestureController) {
      const initialized = await initGestureController();
      if (!initialized) return false;
    }

    const started = await gestureController.start();
    if (!started) {
      return false;
    }

    isGestureActive = true;

    // 启动状态轮询
    pollGestureStatus();

    return true;
  }

  // 停止手势识别
  function stopGestureRecognition() {
    if (gestureController) {
      gestureController.stop();
    }
    isGestureActive = false;
    updateHandStatus(false);
  }

  // 轮询手势状态
  function pollGestureStatus() {
    if (!isGestureActive) return;

    if (gestureController) {
      const status = gestureController.getStatus();
      updateHandStatus(status.isHandDetected, status.currentGesture);
      updateGestureCount(status.gestureCount);
    }

    // 每100ms检查一次状态
    setTimeout(pollGestureStatus, 100);
  }

  // 绑定事件
  gestureToggleBtn.addEventListener('click', togglePanel);
  gestureCloseBtn.addEventListener('click', closePanel);

  startGestureBtn.addEventListener('click', async function () {
    const started = await startGestureRecognition();
    if (started) {
      showToast('手势控制已开启');
    }
  });

  stopGestureBtn.addEventListener('click', function () {
    stopGestureRecognition();
    showToast('手势控制已关闭');
  });

  // 点击面板外部关闭
  gesturePanel.addEventListener('click', function (e) {
    if (e.target === gesturePanel) {
      closePanel();
    }
  });

  // ========================
  // Share functionality
  // ========================

  const shareBtn = document.getElementById('shareBtn');
  const shareModal = document.getElementById('shareModal');
  const closeShare = document.querySelector('.close-share');
  const copyLink = document.getElementById('copyLink');
  const toast = document.getElementById('toast');

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add('show');
    setTimeout(() => {
      toast.classList.remove('show');
    }, 2000);
  }

  shareBtn.addEventListener('click', () => {
    shareModal.classList.add('show');
    document.body.style.overflow = 'hidden';
  });

  function closeShareModal() {
    shareModal.classList.remove('show');
    document.body.style.overflow = '';
  }

  closeShare.addEventListener('click', closeShareModal);

  shareModal.addEventListener('click', (e) => {
    if (e.target === shareModal) {
      closeShareModal();
    }
  });

  copyLink.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText('https://www.jiutiaonanwu.com/');
      showToast('链接已复制到剪贴板');
    } catch (err) {
      showToast('复制失败，请手动复制链接');
    }
  });
});
