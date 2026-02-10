/**
 * 手势识别控制器 - 使用MediaPipe Hands实现手部追踪和连续滑动手势
 * ✋ 张开手掌向上滑动 = 页面上滑
 * ✊ 握拳向下滑动 = 页面下滑
 */

class GestureController {
  constructor(options = {}) {
    // 配置参数
    this.config = {
      // 摄像头配置
      cameraWidth: 640,
      cameraHeight: 480,

      // 手势识别配置
      minDetectionConfidence: 0.7,
      minTrackingConfidence: 0.5,

      // 滚动配置
      scrollSensitivity: 1.2,        // 滚动灵敏度（倍数）
      minScrollDelta: 2,              // 最小滚动增量（像素）
      scrollSmoothing: 0.35,          // 平滑系数 (0-1，越小越平滑)
      maxScrollPerFrame: 25,          // 单帧最大滚动距离

      // 性能配置
      targetFPS: 60,                  // 目标帧率

      ...options
    };

    // 状态变量
    this.isInitialized = false;
    this.isActive = false;
    this.cameraStream = null;
    this.videoElement = null;
    this.canvasElement = null;
    this.canvasCtx = null;
    this.hands = null;
    this.animationFrameId = null;

    // 手势滚动状态
    this.gestureState = {
      isTracking: false,
      currentGesture: null,          // 'open' (手掌) 或 'fist' (握拳)
      lastY: null,                   // 上一帧的手腕Y坐标
      currentY: null,                // 当前帧的手腕Y坐标
      accumulatedDelta: 0,            // 累积的滚动增量
      isHandDetected: false,
      lastScrollTime: 0,
      gestureCount: 0,

      // 滚动平滑
      smoothedDelta: 0,
      previousSmoothedDelta: 0
    };

    // 动画相关
    this.scrollAnimationId = null;
    this.lastFrameTime = 0;

    // 回调函数
    this.onGesture = options.onGesture || null;
    this.onScroll = options.onScroll || null;
    this.onStatusChange = options.onStatusChange || null;
    this.onError = options.onError || null;

    // 绑定上下文
    this._onResults = this._onResults.bind(this);
    this._animateScroll = this._animateScroll.bind(this);
  }

  /**
   * 初始化手势控制器
   */
  async init(videoElement, canvasElement) {
    try {
      this.videoElement = videoElement;
      this.canvasElement = canvasElement;
      this.canvasCtx = canvasElement.getContext('2d');

      // 检查MediaPipe Hands是否已加载
      if (typeof Hands === 'undefined') {
        throw new Error('MediaPipe Hands库未加载，请确保已正确引入');
      }

      // 初始化MediaPipe Hands
      this.hands = new Hands({
        locateFile: (file) => {
          return `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`;
        }
      });

      // 配置Hands
      this.hands.setOptions({
        maxNumHands: 1,
        modelComplexity: 1,
        minDetectionConfidence: this.config.minDetectionConfidence,
        minTrackingConfidence: this.config.minTrackingConfidence
      });

      // 设置结果回调
      this.hands.onResults(this._onResults);

      this.isInitialized = true;
      this._updateStatus('initialized');

      return true;
    } catch (error) {
      console.error('手势控制器初始化失败:', error);
      if (this.onError) this.onError(error);
      return false;
    }
  }

  /**
   * 启动摄像头和手势识别
   */
  async start() {
    if (!this.isInitialized) {
      console.error('手势控制器未初始化');
      return false;
    }

    try {
      // 请求摄像头权限
      this.cameraStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: this.config.cameraWidth },
          height: { ideal: this.config.cameraHeight },
          facingMode: 'user',
          frameRate: { ideal: this.config.targetFPS }
        },
        audio: false
      });

      // 设置视频流
      this.videoElement.srcObject = this.cameraStream;
      await new Promise((resolve) => {
        this.videoElement.onloadedmetadata = () => {
          this.videoElement.play();
          resolve();
        };
      });

      // 启动识别循环
      this.isActive = true;
      this.lastFrameTime = performance.now();
      this._processFrame();
      this._updateStatus('active');

      return true;
    } catch (error) {
      console.error('启动摄像头失败:', error);
      if (error.name === 'NotAllowedError') {
        this._updateStatus('permission_denied');
      } else if (error.name === 'NotFoundError') {
        this._updateStatus('no_camera');
      } else {
        this._updateStatus('error');
      }
      if (this.onError) this.onError(error);
      return false;
    }
  }

  /**
   * 停止手势识别
   */
  stop() {
    this.isActive = false;

    // 停止滚动动画
    if (this.scrollAnimationId) {
      cancelAnimationFrame(this.scrollAnimationId);
      this.scrollAnimationId = null;
    }

    // 停止识别循环
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }

    // 关闭摄像头
    if (this.cameraStream) {
      this.cameraStream.getTracks().forEach(track => track.stop());
      this.cameraStream = null;
    }

    // 清除画布
    if (this.canvasCtx) {
      this.canvasCtx.clearRect(0, 0, this.canvasElement.width, this.canvasElement.height);
    }

    // 重置手势状态
    this.gestureState = {
      isTracking: false,
      currentGesture: null,
      lastY: null,
      currentY: null,
      accumulatedDelta: 0,
      isHandDetected: false,
      lastScrollTime: 0,
      gestureCount: 0,
      smoothedDelta: 0,
      previousSmoothedDelta: 0
    };

    this._updateStatus('stopped');
  }

  /**
   * 处理视频帧
   */
  async _processFrame() {
    if (!this.isActive) return;

    const now = performance.now();
    const deltaTime = now - this.lastFrameTime;

    // 限制帧率
    if (deltaTime < 16) {
      this.animationFrameId = requestAnimationFrame(() => this._processFrame());
      return;
    }

    this.lastFrameTime = now;

    if (this.videoElement.readyState >= 2) {
      // 调整画布尺寸
      this.canvasElement.width = this.videoElement.videoWidth || 640;
      this.canvasElement.height = this.videoElement.videoHeight || 480;

      // 处理当前帧
      await this.hands.send({ image: this.videoElement });
    }

    // 请求下一帧
    this.animationFrameId = requestAnimationFrame(() => this._processFrame());
  }

  /**
   * 处理识别结果
   */
  _onResults(results) {
    if (!this.isActive) return;

    // 清除画布
    this.canvasCtx.save();
    this.canvasCtx.clearRect(0, 0, this.canvasElement.width, this.canvasElement.height);

    // 检测到手部
    if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
      const landmarks = results.multiHandLandmarks[0];
      this.gestureState.isHandDetected = true;

      // 获取手腕位置
      const wrist = landmarks[0];
      const wristX = wrist.x * this.canvasElement.width;
      const wristY = wrist.y * this.canvasElement.height;

      // 检测手势类型
      const gesture = this._detectGesture(landmarks);
      this.gestureState.currentGesture = gesture;

      // 绘制手部关键点和手势提示
      this._drawHandLandmarks(landmarks, gesture);

      // 处理手势滚动
      this._processGestureScroll(wristY, wristX, gesture);
    } else {
      this.gestureState.isHandDetected = false;
      this.gestureState.currentGesture = null;
      this.gestureState.isTracking = false;
      this.gestureState.lastY = null;
    }

    this.canvasCtx.restore();
  }

  /**
   * 检测手势：手掌张开 ✋ 或 握拳 ✊
   * @returns {string} 'open' (手掌张开) 或 'fist' (握拳)
   */
  _detectGesture(landmarks) {
    const fingerStates = this._getFingerStates(landmarks);
    const openFingers = fingerStates.filter(f => f).length;

    // 握拳：0-1根手指张开
    // 张开：3-5根手指张开
    if (openFingers <= 1) {
      return 'fist';  // 握拳
    } else if (openFingers >= 3) {
      return 'open';  // 手掌张开
    }

    // 中间状态，保持之前的判断
    return this.gestureState.currentGesture || null;
  }

  /**
   * 获取手指伸展状态
   */
  _getFingerStates(landmarks) {
    const fingerTips = [4, 8, 12, 16, 20];  // 拇指, 食指, 中指, 无名指, 小指
    const fingerPIPs = [3, 6, 10, 14, 18];  // 各手指的指根关节

    return fingerTips.map((tipIndex, i) => {
      const tip = landmarks[tipIndex];
      const pip = landmarks[fingerPIPs[i]];
      const wrist = landmarks[0];

      if (i === 0) {
        // 拇指：检测拇指是否向外伸展
        const tipDist = Math.hypot(tip.x - wrist.x, tip.y - wrist.y);
        const pipDist = Math.hypot(pip.x - wrist.x, pip.y - wrist.y);
        return tipDist > pipDist * 1.1;
      } else {
        // 其他手指：指尖Y坐标小于指根Y坐标 = 伸展（向上）
        return tip.y < pip.y;
      }
    });
  }

  /**
   * 处理手势滚动
   * ✋ 张开手掌：向上移动手腕 = 向上滚动页面
   * ✊ 握拳：向下移动手腕 = 向下滚动页面
   */
  _processGestureScroll(wristY, wristX, gesture) {
    // 如果没有稳定的手势，不处理
    if (!gesture) {
      this.gestureState.isTracking = false;
      this.gestureState.lastY = null;
      return;
    }

    // 初始化追踪
    if (!this.gestureState.isTracking) {
      this.gestureState.isTracking = true;
      this.gestureState.lastY = wristY;
      this.gestureState.currentY = wristY;
      this.gestureState.accumulatedDelta = 0;
      return;
    }

    // 计算Y轴移动增量
    const deltaY = wristY - this.gestureState.lastY;

    // 更新位置
    this.gestureState.lastY = wristY;
    this.gestureState.currentY = wristY;

    // 计算滚动增量
    let scrollDelta = 0;

    if (gesture === 'open') {
      // ✋ 张开手掌：向上移动 = 向上滚动
      // deltaY < 0 表示手腕向上移动（屏幕坐标系）
      if (deltaY < -0.002) {
        scrollDelta = deltaY * 80;  // 负值表示向上滚动
      }
    } else if (gesture === 'fist') {
      // ✊ 握拳：向下移动 = 向下滚动
      // deltaY > 0 表示手腕向下移动
      if (deltaY > 0.002) {
        scrollDelta = deltaY * 80;  // 正值表示向下滚动
      }
    }

    // 累积滚动增量
    if (Math.abs(scrollDelta) > 0.5) {
      this.gestureState.accumulatedDelta += scrollDelta;

      // 启动滚动动画
      if (!this.scrollAnimationId) {
        this.scrollAnimationId = requestAnimationFrame(this._animateScroll);
      }
    }
  }

  /**
   * 动画滚动
   */
  _animateScroll() {
    if (!this.isActive) return;

    const delta = this.gestureState.accumulatedDelta;

    if (Math.abs(delta) > 0.5) {
      // 应用平滑处理
      const smoothedDelta = this.gestureState.smoothedDelta * (1 - this.config.scrollSmoothing) +
        delta * this.config.scrollSmoothing;

      // 限制单次滚动量
      let clampedDelta = smoothedDelta * this.config.scrollSensitivity;
      clampedDelta = Math.max(-this.config.maxScrollPerFrame,
        Math.min(this.config.maxScrollPerFrame, clampedDelta));

      // 执行滚动
      if (Math.abs(clampedDelta) > 0.5) {
        // clampedDelta > 0: 向下滚动
        // clampedDelta < 0: 向上滚动
        const scrollAmount = Math.abs(clampedDelta);

        window.scrollBy({
          top: clampedDelta,  // 正值=向下，负值=向上
          behavior: 'auto'
        });

        // 更新计数
        this.gestureState.gestureCount++;

        // 触发回调
        if (this.onScroll) {
          this.onScroll({
            gesture: this.gestureState.currentGesture,
            direction: clampedDelta > 0 ? 'down' : 'up',
            delta: clampedDelta,
            count: this.gestureState.gestureCount
          });
        }
      }

      // 应用衰减
      this.gestureState.smoothedDelta = smoothedDelta;
      this.gestureState.accumulatedDelta = delta * 0.4;
    }

    // 继续动画循环
    if (Math.abs(this.gestureState.accumulatedDelta) > 0.5) {
      this.scrollAnimationId = requestAnimationFrame(this._animateScroll);
    } else {
      this.gestureState.accumulatedDelta = 0;
      this.gestureState.smoothedDelta = 0;
      this.scrollAnimationId = null;
    }
  }

  /**
   * 绘制手部关键点和手势状态
   */
  _drawHandLandmarks(landmarks, gesture) {
    const connections = [
      [0, 1], [1, 2], [2, 3], [3, 4],
      [0, 5], [5, 6], [6, 7], [7, 8],
      [0, 9], [9, 10], [10, 11], [11, 12],
      [0, 13], [13, 14], [14, 15], [15, 16],
      [0, 17], [17, 18], [18, 19], [19, 20],
      [5, 9], [9, 13], [13, 17]
    ];

    const canvasWidth = this.canvasElement.width;
    const canvasHeight = this.canvasElement.height;

    // 获取手腕位置
    const wrist = landmarks[0];
    const wristX = wrist.x * canvasWidth;
    const wristY = wrist.y * canvasHeight;

    // 根据手势类型设置颜色
    let lineColor = 'rgba(147, 112, 219, 0.6)';
    let pointColor = 'rgba(255, 255, 255, 0.8)';
    let glowColor = 'rgba(147, 112, 219, 0.5)';
    let gestureEmoji = '👋';
    let gestureText = '检测中...';
    let scrollHint = '';

    if (gesture === 'open') {
      // ✋ 张开手掌 - 绿色系 - 向上滚动
      lineColor = 'rgba(68, 204, 68, 0.8)';
      pointColor = 'rgba(100, 255, 150, 0.95)';
      glowColor = 'rgba(68, 204, 68, 0.7)';
      gestureEmoji = '✋';
      gestureText = '手掌张开';
      scrollHint = '向上滑动 ↑ 向上滚';
    } else if (gesture === 'fist') {
      // ✊ 握拳 - 橙色系 - 向下滚动
      lineColor = 'rgba(255, 136, 0, 0.8)';
      pointColor = 'rgba(255, 200, 100, 0.95)';
      glowColor = 'rgba(255, 136, 0, 0.7)';
      gestureEmoji = '✊';
      gestureText = '握拳';
      scrollHint = '向下滑动 ↓ 向下滚';
    }

    // 绘制连接线
    this.canvasCtx.strokeStyle = lineColor;
    this.canvasCtx.lineWidth = 3;

    connections.forEach(([i, j]) => {
      const start = landmarks[i];
      const end = landmarks[j];
      this.canvasCtx.beginPath();
      this.canvasCtx.moveTo(start.x * canvasWidth, start.y * canvasHeight);
      this.canvasCtx.lineTo(end.x * canvasWidth, end.y * canvasHeight);
      this.canvasCtx.stroke();
    });

    // 绘制关键点
    landmarks.forEach((landmark, index) => {
      const x = landmark.x * canvasWidth;
      const y = landmark.y * canvasHeight;

      let radius = 5;
      let color = pointColor;

      if (index === 0) {
        radius = 10;
        color = gesture === 'open' ? 'rgba(68, 204, 68, 1)' : 'rgba(255, 136, 0, 1)';
      } else if ([4, 8, 12, 16, 20].includes(index)) {
        radius = 7;
      } else if (index === 9) {
        radius = 8;
      }

      this.canvasCtx.beginPath();
      this.canvasCtx.arc(x, y, radius, 0, 2 * Math.PI);
      this.canvasCtx.fillStyle = color;
      this.canvasCtx.fill();
      this.canvasCtx.strokeStyle = 'rgba(0, 0, 0, 0.3)';
      this.canvasCtx.lineWidth = 1;
      this.canvasCtx.stroke();
    });

    // 绘制手腕光环
    this.canvasCtx.beginPath();
    this.canvasCtx.arc(wristX, wristY, 35, 0, 2 * Math.PI);
    this.canvasCtx.strokeStyle = glowColor;
    this.canvasCtx.lineWidth = 4;
    this.canvasCtx.stroke();

    // 绘制滚动方向指示
    if (this.gestureState.isTracking && this.gestureState.accumulatedDelta !== 0) {
      const delta = this.gestureState.accumulatedDelta;
      const direction = delta > 0 ? '↓' : '↑';
      const arrowColor = delta > 0 ? 'rgba(255, 136, 0, 0.9)' : 'rgba(68, 204, 68, 0.9)';

      this.canvasCtx.font = 'bold 24px Arial';
      this.canvasCtx.fillStyle = arrowColor;
      this.canvasCtx.textAlign = 'center';
      this.canvasCtx.fillText(direction, wristX, wristY - 50);
    }

    // 绘制手势提示
    this.canvasCtx.font = 'bold 48px Arial';
    this.canvasCtx.fillStyle = glowColor;
    this.canvasCtx.textAlign = 'center';
    this.canvasCtx.fillText(gestureEmoji, wristX, wristY + 80);

    this.canvasCtx.font = 'bold 16px "Zen Maru Gothic", Arial';
    this.canvasCtx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    this.canvasCtx.fillText(gestureText, wristX, wristY + 105);

    if (scrollHint) {
      this.canvasCtx.font = '14px "Zen Maru Gothic", Arial';
      this.canvasCtx.fillStyle = 'rgba(255, 255, 255, 0.7)';
      this.canvasCtx.fillText(scrollHint, wristX, wristY + 128);
    }
  }

  /**
   * 更新状态并触发回调
   */
  _updateStatus(status) {
    if (this.onStatusChange) {
      this.onStatusChange(status);
    }
  }

  /**
   * 获取控制器状态
   */
  getStatus() {
    return {
      isInitialized: this.isInitialized,
      isActive: this.isActive,
      isHandDetected: this.gestureState.isHandDetected,
      currentGesture: this.gestureState.currentGesture,
      gestureCount: this.gestureState.gestureCount
    };
  }

  /**
   * 更新配置
   */
  updateConfig(newConfig) {
    this.config = { ...this.config, ...newConfig };
  }
}

// 导出类
window.GestureController = GestureController;
