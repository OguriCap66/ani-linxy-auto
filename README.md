# 四万分之一 自动领包 / 开爆

用于 [ani.linxy.dev](https://ani.linxy.dev/) 的 Tampermonkey 脚本：自动领取市场卡包、基础包、黄金名人包和宝箱，并自动开包翻卡。

## 安装

先安装 [Tampermonkey](https://www.tampermonkey.net/)，再打开下面这个地址安装脚本：

https://raw.githubusercontent.com/OguriCap66/ani-linxy-auto/main/ani-linxy-auto.user.js

从该地址安装一次之后，油猴会按脚本头里的 `@updateURL` 自动检查更新。以后仓库里的 `@version` 升高，油猴就会提示更新。

也可以在油猴的脚本管理里手动点「检查更新」。

## 使用

打开 [ani.linxy.dev](https://ani.linxy.dev/) 后，页面右上角会出控制面板。挂机前先打开「后台保活」，会弹出小窗；开着小窗时可以切到后台继续领包开包。关掉小窗会停止保活。

默认会保留「黄金名人包」；需要名字的前世/同名包会跳过，不自动开。

「优先全开」（需星辰≥5 且至少 2 包；只剩 1 包仍单开）（默认关）：打开后，开包时优先点游戏的「全开」并确认。星辰不足 5 时，即使开了这个开关也照旧单包开；开着「保留黄金名人包」且手里有黄金名人包时，也照旧单包开，避免全开把保留的包一起开掉。

## 许可

MIT
