// The short labels appear in the editor; the descriptions are sent to the artist.
export const visualChoices = {
  style: { label: '画风', items: {
    auto: ['跟随参考', '延续参考图的造型与笔触，无参考图时统一画面质感'],
    watercolor: ['透明水彩', '透明水彩薄层罩染，保留纸白与湿边晕色'],
    gouache: ['不透明水粉', '水粉平涂叠加干笔，块面交界保留手绘笔触'],
    cel: ['赛璐璐动画', '清晰线稿与赛璐璐色块，以分明的明暗两阶塑形'],
    ink: ['水墨淡彩', '以浓淡墨线和大块留白组织形体，局部敷淡彩'],
    print: ['套色版画', '用有限套色、雕刻排线和轻微错版表现材质'],
    comic: ['黑白漫画', '黑白墨线、网点与实黑投影组织灰阶'],
    oil: ['厚涂油画', '油彩厚涂，以刮刀和可见的短笔触塑造体积'],
    film: ['胶片摄影', '写实胶片摄影质感，保留细颗粒与柔和的高光过渡'],
    collage: ['剪纸拼贴', '用剪纸轮廓、叠纸投影和纸纤维表现层次'],
  } },
  angle: { label: '镜头视角', items: {
    auto: ['随场景', ''], eye: ['平视', '镜头与人物视线齐平'], low: ['低机位仰拍', '低机位朝上取景，用上方空间衬出主体'],
    high: ['高机位俯拍', '从人物斜上方俯拍，让地面交代空间关系'], top: ['正上方鸟瞰', '镜头从正上方垂直俯拍，以动作轮廓交代事件'],
    shoulder: ['过肩镜头', '从另一人的肩后取景，以前景肩线引向主角'], side: ['侧面取景', '从人物正侧面捕捉轮廓与动作方向'],
    pov: ['第一人称', '以现场目击者的视点取景，让近处物件界定观看位置'],
  } },
  lens: { label: '镜头焦段', items: {
    auto: ['随场景', ''], wide: ['24mm 广角', '以 24mm 广角强化近大远小的透视，给环境留出篇幅'],
    street: ['35mm 纪实', '采用 35mm 纪实视野，同时交代人物与身边环境'], normal: ['50mm 标准', '采用 50mm 标准视野，保持自然透视和比例'],
    portrait: ['85mm 人像', '以 85mm 人像视野柔化背景，突出人物轮廓'], tele: ['135mm 长焦', '采用 135mm 长焦压缩纵深，让远处色块与主体叠合'],
  } },
  composition: { label: '构图', items: {
    auto: ['随场景', ''], thirds: ['三分法', '把主角放在三分线交点，视线方向留出空间'], symmetric: ['中心对称', '以主体为中轴，左右呼应的形状形成稳定对称'],
    diagonal: ['对角线', '让道具与人物动作沿对角线贯穿画面'], frame: ['框中框', '利用场景里的开口或前景边缘围出第二层画框'],
    negative: ['大面积留白', '把主要动作收在画面一侧，用成片留白衬出轮廓'], layers: ['前中后景', '前景遮挡、中景动作与远处环境形成三层纵深'],
    leading: ['引导线', '让场景中连续的边线把视线引向关键动作'],
  } },
  light: { label: '光线', items: {
    auto: ['随场景', ''], diffuse: ['阴天漫射', '用阴天漫射光压低明暗反差，保留面部细节'],
    rim: ['逆光轮廓', '以逆光勾出发梢和衣缘的轮廓，暗部保留层次'], window: ['侧窗光', '侧窗透入一束光，面部和背景落在不同明度'],
    neon: ['霓虹混光', '两种不同色温的霓虹光从两侧照亮主体，暗部映出局部色彩'],
    golden: ['黄金时刻', '低角度金色斜光穿过场景，投下细长暖影'], stage: ['单束聚光', '一束聚光落在关键动作上，周围环境渐入暗部'],
  } },
  palette: { label: '色彩', items: {
    auto: ['随场景', ''], earth: ['低饱和大地色', '环境以低饱和赭石、灰绿和米色为主'],
    contrast: ['冷暖对照', '以暖色焦点对照偏冷环境，控制次要色块的饱和度'], pastel: ['粉彩浅色', '用清透的粉彩浅色建立柔和层次'],
    accent: ['单色点睛', '压低环境色彩，只在叙事焦点保留一处醒目颜色'], dusk: ['靛蓝与琥珀', '环境以靛蓝铺底，让琥珀色点光串起画面'],
  } },
};

export const illustrationPresets = [
  { name: '霓虹电影剧照', choices: { genre: 'drama', style: 'film', framing: 'medium', angle: 'eye', lens: 'street', composition: 'layers', light: 'neon', palette: 'dusk' } },
  { name: '淡彩生活绘本', choices: { genre: 'life', style: 'watercolor', framing: 'subject', composition: 'negative', light: 'diffuse', palette: 'pastel' } },
  { name: '舞台谢幕', choices: { genre: 'stage', style: 'gouache', framing: 'full', angle: 'low', composition: 'symmetric', light: 'stage', palette: 'contrast' } },
  { name: '黑白悬疑分镜', choices: { genre: 'mystery', style: 'comic', framing: 'expression', angle: 'shoulder', composition: 'frame', light: 'window' } },
  { name: '旅行速写', choices: { genre: 'travel', style: 'watercolor', framing: 'wide', angle: 'eye', composition: 'leading', palette: 'earth' } },
  { name: '复古运动海报', choices: { genre: 'sport', style: 'print', framing: 'full', angle: 'low', composition: 'diagonal', palette: 'accent' } },
  { name: '奇幻剪纸剧场', choices: { genre: 'open', style: 'collage', framing: 'wide', composition: 'layers', light: 'rim' } },
  { name: '荒诞动画定格', choices: { genre: 'absurd', style: 'cel', framing: 'medium', angle: 'high', composition: 'symmetric', palette: 'contrast' } },
  { name: '水墨山行', choices: { genre: 'travel', style: 'ink', framing: 'wide', composition: 'negative', light: 'diffuse' } },
  { name: '古典油画肖像', choices: { genre: 'drama', style: 'oil', framing: 'close', angle: 'side', composition: 'thirds', light: 'window', palette: 'earth' } },
];

export const extraMoments = {
  life: ['在菜市把秤砣推回原位，摊主正往纸袋里多塞一颗青梅', '在楼梯转角为邻居托住快散架的纸箱，两双鞋停在同一级台阶上'],
  absurd: ['在宠物合影区举着零食指挥狗群，唯一看向镜头的是摄影师身后的猫', '在空剧场排演掌声，把两只手停在半空，台下的清洁工先鼓起了掌', '在钟表店给一排闹钟校时，自己的腕表却从袖口滑进了上发条的抽屉'],
  drama: ['在搬家车前捧着两把旧钥匙，迟迟没有把其中一把递出去', '在候诊室把一杯早已凉透的茶移到另一个空座前', '隔着落满灰尘的橱窗，用指尖擦出一道缝确认里面那架钢琴'],
  open: ['在漂浮的花园收拾工具，铲出的泥土沿一条看不见的轨道缓缓升起', '在海底邮局替水母递信，透明伞盖上映着寄件人的手写地址', '在会移动的图书馆拼拢两排书架，让失散的半张地图重新接上'],
  mystery: ['在旅馆寄存柜前对照两张号码牌，发现缺口恰好能拼在一起', '从显影盘夹起一张照片，角落里的钟和墙上那只停在同一分钟', '在旧戏票背面拓出钥匙形的压痕，抬眼看向挂满锁的后台门', '翻开失物手册，一朵压干的花正落在被撕去的一页上', '把录音带举到灯前，发现带芯里夹着一小段颜色不同的胶片', '在退潮的码头循着鞋印蹲下，水洼里的倒影露出栈桥底下的红绳'],
  travel: ['在山间小站摊开盖满戳的地图，站员用铅笔替它补上一段新线路', '在轮渡舷窗边接住一张飘来的速写，窗外的小岛正和画上的轮廓重合', '在山路弯道把自行车倒过来修链条，驮筐里的野花滚落在路标旁', '在驿站屋檐下把湿明信片一张张排开，给下一位旅人留出半条长凳', '在盐湖边托住被风翻起的帽子，水中的倒影比人先碰到帽檐', '在清晨的集市指着一幅手绘路线图，请推着鱼车的摊主认路'],
  stage: ['在侧幕替搭档扣好松脱的袖扣，台口的光已经移到两人脚边', '在空剧场排到最后一个动作，看见清洁工拿着拖把在最后一排跟跳', '蹲在布景后缝好纸月亮，把露出的针脚转向观众看不到的一面', '在返场前把一枝折断的花别进乐谱夹，指挥棒正越过幕布边缘', '拎着道具灯笼走下台阶，让突然停电的后台露出一小圈路', '在化妆镜前揭下一半假须，身后的小演员正照着镜子学同一个表情'],
  sport: ['在终点线前俯身把滚出赛道的接力棒递回另一队手中', '在雨后的露天球场试投，球落下时水洼映出篮网的一圈涟漪', '在攀岩墙下张开双手接住滑下的粉袋，白粉在手心留下半个指印', '在空冰场沿边线收起最后一个路锥，冰面还留着练习的双弧', '在拳台边替对手系紧松开的护腕，两双手套暂时靠在一起', '在起跑架前重新绑鞋带，旁边的选手把落到白线上的号码布递回来'],
};
