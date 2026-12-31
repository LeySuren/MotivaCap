import { ulid } from 'ulid';
import type { CanvasNodePosition, CanvasZone, Card, CardLink } from '@/types';
import { makeCanonicalLinkKey } from '@/core/treeRules';
import type { StorageAdapter } from './StorageAdapter';

function createArtworkSvgBlob(opts: {
  bg1: string;
  bg2: string;
  accent: string;
  title: string;
  subtitle: string;
  glyph: string;
}): Blob {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" width="960" height="540">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${opts.bg1}"/>
      <stop offset="100%" stop-color="${opts.bg2}"/>
    </linearGradient>
    <radialGradient id="glow" cx="78%" cy="24%" r="55%">
      <stop offset="0%" stop-color="${opts.accent}" stop-opacity="0.38"/>
      <stop offset="100%" stop-color="${opts.accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="960" height="540" rx="28" fill="url(#g)"/>
  <rect width="960" height="540" rx="28" fill="url(#glow)"/>
  <circle cx="760" cy="140" r="110" fill="none" stroke="${opts.accent}" stroke-opacity="0.28" stroke-width="2"/>
  <circle cx="760" cy="140" r="68" fill="none" stroke="${opts.accent}" stroke-opacity="0.48" stroke-width="1.5" stroke-dasharray="6 6"/>
  <text x="760" y="156" text-anchor="middle" font-size="48" fill="${opts.accent}" font-family="system-ui, -apple-system, sans-serif">${opts.glyph}</text>
  <text x="64" y="396" font-size="44" font-weight="700" fill="#F4F6FA" font-family="system-ui, -apple-system, sans-serif">${opts.title}</text>
  <text x="64" y="446" font-size="22" fill="#9BA6BC" font-family="system-ui, -apple-system, sans-serif">${opts.subtitle}</text>
</svg>`;
  return new Blob([svg], { type: 'image/svg+xml' });
}

/**
 * Populates a curated flat starter deck with bidirectional links and a pre-arranged
 * Milanote-style thinking canvas (2 visual zones + spaced coordinates) on very first launch.
 */
export async function seedStarterDataIfEmpty(
  storage: StorageAdapter,
  knownEmpty = false
): Promise<boolean> {
  if (!knownEmpty) {
    const existing = await storage.listCards();
    if (existing.length > 0) return false;
  }

  const now = Date.now();

  const cameraCover = await storage.saveImageAsset(
    createArtworkSvgBlob({
      bg1: '#151926',
      bg2: '#0B0E17',
      accent: '#F59E0B',
      title: 'FILM · 35MM',
      subtitle: '延迟显影 × 慢节奏胶片相机概念',
      glyph: '◎',
    }),
    { ext: 'svg', width: 960, height: 540 }
  );

  const filmGrainImg = await storage.saveImageAsset(
    createArtworkSvgBlob({
      bg1: '#1A1412',
      bg2: '#0E0B0A',
      accent: '#FB923C',
      title: 'KODAK 400 · GRAIN',
      subtitle: '高光暖调 · 暗部青绿偏移曲线',
      glyph: '◈',
    }),
    { ext: 'svg', width: 960, height: 540 }
  );

  const lightingCover = await storage.saveImageAsset(
    createArtworkSvgBlob({
      bg1: '#111A24',
      bg2: '#0A0E14',
      accent: '#38BDF8',
      title: '2700K · AMBIENT',
      subtitle: '低位落地灯 + 间接洗墙氛围',
      glyph: '✦',
    }),
    { ext: 'svg', width: 960, height: 540 }
  );

  const cameraId = ulid();
  const lutId = ulid();
  const viewfinderId = ulid();
  const mvpId = ulid();
  const roomId = ulid();
  const lightingPresetId = ulid();
  const deskAudioId = ulid();
  const coffeeId = ulid();
  const philosophyId = ulid();

  const cards: Card[] = [
    {
      id: cameraId,
      parentId: null,
      title: '做一个「延迟显影」复古相机 App',
      contentMd: `![延迟显影概念图](rollidea://asset/${cameraCover.id})

拍完照片不能立刻看，必须等 **6 小时暗房显影**，把拍照重新变成一件有期待感的小事。

- 每天限量 12 张底片，用完只能等明天
- 模拟真实过片拨杆的线性马达震动
- 暗房界面参考 [[客厅氛围光改造计划]] 的暖暗光色温

> 点击底部双链胶囊可顺藤摸瓜漫游相关灵感，或切换到顶栏「思考画布」自由排布连线。`,
      coverAssetId: cameraCover.id,
      tags: ['独立开发', '产品灵感'],
      sortOrder: 0,
      createdAt: now - 50000,
      updatedAt: now - 50000,
      deletedAt: null,
    },
    {
      id: lutId,
      parentId: null,
      title: '胶片颗粒与暗部青绿 LUT 思路',
      contentMd: `![胶片色彩曲线](rollidea://asset/${filmGrainImg.id})

想让手机直出有接近 **Portra 400** 的胶片质感，重点不在过度降饱和，而在三个细节：

1. **高光卷落（Highlight Roll-off）**：让亮部柔和过渡，不过曝死白
2. **暗部轻微青绿抬升**：黑位不压死，保留空气感
3. **随亮度变化的有机颗粒**：中间调颗粒最细腻，暗部略粗

- [x] 收集 10 组真实胶片扫描样张
- [ ] 用 Metal / Shader 写一版实时 3D LUT 预览
- [ ] 对比不同感光度（ISO 200 / 800）的颗粒密度`,
      coverAssetId: filmGrainImg.id,
      tags: ['图像算法', '独立开发'],
      sortOrder: 1,
      createdAt: now - 49000,
      updatedAt: now - 49000,
      deletedAt: null,
    },
    {
      id: viewfinderId,
      parentId: null,
      title: '首屏取景器极简交互草图',
      contentMd: `打开 App **0.5 秒内直达取景器**，不做任何注册登录弹窗。

### 屏幕只保留 3 个元素
- 顶部小窗：剩余底片张数（如 \`07 / 12\`）
- 中央取景框：3:2 经典画幅 + 微弱光学取景器角标
- 底部快门：按下时有机械快门清脆声效，随后自动收进暗房倒计时

==克制就是最好的设计==——如果用户需要调 20 个参数，那就失去了随手捕捉瞬间的松弛感。`,
      coverAssetId: null,
      tags: ['交互设计', '独立开发'],
      sortOrder: 2,
      createdAt: now - 48000,
      updatedAt: now - 48000,
      deletedAt: null,
    },
    {
      id: mvpId,
      parentId: null,
      title: 'MVP 两周冲刺里程碑',
      contentMd: `先把最小闭环跑通，让自己每天愿意用起来：

- [x] 确定核心卖点：12 张底片 + 6 小时显影
- [ ] 完成取景拍照与本地暗房队列
- [ ] 内置 2 套招牌胶片滤镜（暖调日光 / 夜间电影）
- [ ] 邀请 5 位喜欢扫街的朋友内测一周

> 如果连自己一周后都不想打开它，就果断调整方向。`,
      coverAssetId: null,
      tags: ['独立开发', '里程碑'],
      sortOrder: 3,
      createdAt: now - 47000,
      updatedAt: now - 47000,
      deletedAt: null,
    },
    {
      id: roomId,
      parentId: null,
      title: '客厅氛围光改造计划',
      contentMd: `![2700K 氛围光草图](rollidea://asset/${lightingCover.id})

关掉刺眼的主吸顶灯，用 **多点低位暖光** 把客厅变成晚上最放松的阅读和灵感角落。

- 沙发旁：2700K 钓鱼落地灯（定向阅读）
- 电视墙后：隐藏式线性灯带（柔和洗墙，消除屏幕反差）
- 书架格：迷你磁吸射灯，照亮黑胶与手办`,
      coverAssetId: lightingCover.id,
      tags: ['生活美学', '家居改造'],
      sortOrder: 4,
      createdAt: now - 40000,
      updatedAt: now - 40000,
      deletedAt: null,
    },
    {
      id: lightingPresetId,
      parentId: null,
      title: '三路灯光色温与场景预设',
      contentMd: `通过智能插座与可调光灯泡，设定三个一键切换场景：

1. **深夜电影模式**：仅留电视墙后 15% 暖光灯带，零反光
2. **阅读与写笔记**：落地灯 60%（3000K）+ 书架微光
3. **朋友来访聊天**：三路全开 70%（3200K），明亮但不刺眼

- [ ] 测量沙发背墙距离，确认灯带长度（约 3.2m）
- [ ] 挑选显色指数 Ra > 95 的全光谱灯泡`,
      coverAssetId: null,
      tags: ['家居改造'],
      sortOrder: 5,
      createdAt: now - 39000,
      updatedAt: now - 39000,
      deletedAt: null,
    },
    {
      id: deskAudioId,
      parentId: null,
      title: '桌面理线与极简音响摆放',
      contentMd: `视觉上的凌乱感，**80% 来自垂挂的电线**。

- 桌下安装免打孔理线槽，把插线板和电源适配器全部藏进底部
- 桌面只保留一根磁吸 Type-C 线与一对近场监听音箱
- 音箱底部加 15° 硅胶减震垫，指向耳朵高度，听播客和 Lo-Fi 人声瞬间通透很多`,
      coverAssetId: null,
      tags: ['家居改造', '生活美学'],
      sortOrder: 6,
      createdAt: now - 38000,
      updatedAt: now - 38000,
      deletedAt: null,
    },
    {
      id: coffeeId,
      parentId: null,
      title: '零散灵感：手冲咖啡风味轮日记',
      contentMd: `每次喝到惊艳的豆子，过一周就忘了冲煮参数和香气细节。

下次可以随手记 3 行：
- **豆子与烘焙度**：例如埃塞水洗浅烘
- **水温 / 粉水比**：92°C，1:15，总时长 2 分 10 秒
- **最打动我的一口**：放凉到 50°C 时的白桃与茉莉尾韵

> 在思考画布上，随时可以从这张卡的边缘拖出一条线，把它和任何相关灵感连接起来。`,
      coverAssetId: null,
      tags: ['生活灵感', '咖啡'],
      sortOrder: 7,
      createdAt: now - 30000,
      updatedAt: now - 30000,
      deletedAt: null,
    },
    {
      id: philosophyId,
      parentId: null,
      title: '为什么「循环刷灵感」比文件夹更有效？',
      contentMd: `大多数笔记软件像**只进不出的仓库**——记录时满怀热情，存进多层文件夹后就再也没打开过。

把想法做成可循环乱序刷动的卡组后：
- 碎片时间随手上下刷几张，**旧想法会在新语境下突然碰撞出火花**
- 像 [[做一个「延迟显影」复古相机 App]] 这样的长期项目，隔几天刷到一次就会自然冒出新点子
- 平等卡片 + 双链 + 自由思考画布：刷卡激发联想，画布沉淀结构，永远不被层级目录束缚`,
      coverAssetId: null,
      tags: ['思考', '产品灵感'],
      sortOrder: 8,
      createdAt: now - 20000,
      updatedAt: now - 20000,
      deletedAt: null,
    },
  ];

  const makeLink = (a: string, b: string, ts: number): CardLink => {
    const key = makeCanonicalLinkKey(a, b);
    return {
      ...key,
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
    };
  };

  const links: CardLink[] = [
    makeLink(cameraId, lutId, now - 49000),
    makeLink(cameraId, viewfinderId, now - 48000),
    makeLink(cameraId, mvpId, now - 47000),
    makeLink(roomId, lightingPresetId, now - 39000),
    makeLink(roomId, deskAudioId, now - 38000),
  ];

  // Curated Milanote-style initial canvas layout (2 vivid unique-color visual zones + 2 loose cards)
  const canvasZones: CanvasZone[] = [
    {
      id: ulid(),
      title: '独立开发 · 复古相机',
      x: 60,
      y: 60,
      width: 612,
      height: 528,
      tone: 'blue',
      createdAt: now - 50000,
      updatedAt: now - 50000,
      deletedAt: null,
    },
    {
      id: ulid(),
      title: '居家氛围与空间改造',
      x: 732,
      y: 60,
      width: 600,
      height: 528,
      tone: 'green',
      createdAt: now - 40000,
      updatedAt: now - 40000,
      deletedAt: null,
    },
  ];

  const canvasPositions: CanvasNodePosition[] = [
    { cardId: cameraId, x: 96, y: 120, updatedAt: now - 50000 },
    { cardId: lutId, x: 396, y: 120, updatedAt: now - 49000 },
    { cardId: viewfinderId, x: 96, y: 372, updatedAt: now - 48000 },
    { cardId: mvpId, x: 396, y: 372, updatedAt: now - 47000 },
    { cardId: roomId, x: 768, y: 120, updatedAt: now - 40000 },
    { cardId: lightingPresetId, x: 1068, y: 120, updatedAt: now - 39000 },
    { cardId: deskAudioId, x: 768, y: 372, updatedAt: now - 38000 },
    { cardId: philosophyId, x: 240, y: 648, updatedAt: now - 20000 },
    { cardId: coffeeId, x: 768, y: 648, updatedAt: now - 30000 },
  ];

  if (storage.upsertCardsBatch) {
    await storage.upsertCardsBatch(cards);
  } else {
    for (const card of cards) {
      await storage.upsertCard(card);
    }
  }

  if (storage.saveGraphState) {
    await storage.saveGraphState({ links, canvasPositions, canvasZones });
  }

  return true;
}
