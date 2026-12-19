// 所有 AI 生成用到的提示词，统一在这里定义。
// 插件（obsidian-plugin/src/main.js）与导入 CLI（scripts/elc.mjs）都从这里取；
// 「查看提示词」面板读取的是同一份内容，温度与模型配置也随提示词一起返回，避免两处漂移。

export const PROMPT_CATALOG = [
  {
    id: 'card',
    title: '知识卡片解释',
    where: '划词 → 知识卡片 → AI 生成解释',
    temp: 0.3,
    cfg: 'main',
    sample: {
      phrase: 'limits to human sporting performance',
      question: 'limit 搭配不同的介词要怎么使用？',
      context: 'Limits to human sporting performance are not yet in sight',
    },
  },
  {
    id: 'quickAsk',
    title: 'AI 快速问答',
    where: '阅读 / 听力详情页 → 右下角「AI 快速问答」，划词后提问可带上选中原文',
    temp: 0.3,
    cfg: 'main',
    sample: {
      title: 'PLAY IS A SERIOUS BUSINESS',
      selection: 'Play may look like a carefree and exuberant way to pass the time',
      history: '',
      question: 'limits 为什么要加 s？为什么用 to？',
    },
  },
  {
    id: 'quiz',
    title: '生成记忆题',
    where: '文章页 → 生成记忆题（8 题）',
    temp: 0.4,
    cfg: 'script',
    sample: {
      title: 'How much higher? How much faster?',
      body: '[¶1] Limits to human sporting performance are not yet in sight\n\n[¶2] Since the early years of the twentieth century…',
      words: 'performance (n.): 表现\ngenetics (n.): 遗传学\nplyometrics (n.): 爆发力训练',
      n: 8,
    },
  },
  {
    id: 'wordCore',
    title: '词条词典义',
    where: '添加词条 / AI 补释义：先不看上下文，取该词本身的词典义',
    temp: 0.1,
    cfg: 'main',
    sample: {
      word: 'federation',
    },
  },
  {
    id: 'fillWord',
    title: '单词上下文义',
    where: '添加词条时补词性、释义、搭配',
    temp: 0.2,
    cfg: 'main',
    sample: {
      word: 'plyometrics',
      title: 'How much higher? How much faster?',
      context: 'These methods include strength training … as well as plyometrics, a technique pioneered in the former Soviet Union.',
    },
  },
  {
    id: 'entryGloss',
    title: '词条短义（第一步）',
    where: '复习 → 词条复习：先把词条释义收成一个 4–8 字词典式短义 + 语义轴',
    temp: 0.2,
    cfg: 'main',
    sample: { word: 'appreciably', pos: 'adv.', meaning: '文中指变化大到可以察觉的程度' },
  },
  {
    id: 'entryDistract',
    title: '词条干扰项（第二步）',
    where: '复习 → 词条复习：短义定了以后，再单独要三个不同语义轴的干扰项',
    temp: 0.4,
    cfg: 'main',
    sample: {
      word: 'appreciably',
      pos: 'adv.',
      gloss: '明显地',
      axis: '程度',
      avoid: [{ usedAxis: ['程度'], usedZh: ['显著地'] }],
    },
  },
  {
    id: 'entrySentence',
    title: '词条例句补位',
    where: '复习 → 词条复习：本篇正文里找不到该词原句时，借 AI 造一句',
    temp: 0.4,
    cfg: 'main',
    sample: { word: 'rub', pos: 'v.', gloss: '摩擦', title: 'What Do Whales Feel?' },
  },
  {
    id: 'entryExplain',
    title: '词条 AI 解析',
    where: '复习 → 词条复习：答题后点「AI 解析」，讲清这个词和这几个选项',
    temp: 0.3,
    cfg: 'main',
    sample: {
      word: 'adage',
      pos: 'n.',
      gloss: '谚语',
      context: '"The athlete must choose his parents carefully," says Jesus Dapena, invoking an oft-cited adage.',
      options: ['谚语', '轶事', '统计数字', '书面申请'],
      answer: '谚语',
      picked: '轶事',
    },
  },
  {
    id: 'outline',
    title: '阅读骨架',
    where: '导入材料 / 更新译文 → 生成全文骨架与术语表',
    temp: 0.2,
    cfg: 'main',
    sample: {
      title: 'How much higher? How much faster?',
      numbered: '[1] Limits to human sporting performance are not yet in sight\n[2] Since the early years of the twentieth century…',
      ids: [1, 2],
    },
  },
  {
    id: 'translate',
    title: '逐段翻译',
    where: '导入材料 / 更新译文 → 每段单独翻译',
    temp: 0.2,
    cfg: 'main',
    sample: {
      title: 'How much higher? How much faster?',
      skeleton: '1. 人类运动极限尚未可见\n2. 百年间各项成绩稳步提升',
      glossary: 'micro-enterprise → 微型企业\ncredit → 信贷',
      prevText: '…almost thirty percent faster.',
      text: 'No one theory can explain improvements in performance, but the most important factor has been genetics.',
      heading: false,
    },
  },
  {
    id: 'extract',
    title: 'AI 挑词',
    where: '文章页 → AI 挑词（逐段调用）',
    temp: 0.2,
    cfg: 'main',
    sample: {
      text: 'No one theory can explain improvements in performance, but the most important factor has been genetics.',
      zh: '没有一种理论能解释成绩的提升，但最重要的因素是遗传。',
      taken: ['performance', 'athlete'],
      perPara: 3,
    },
  },
  {
    id: 'script',
    title: '朗读稿生成',
    where: '首页 → 播放词条 / 编辑朗读稿 → 生成朗读稿',
    temp: 0.3,
    cfg: 'script',
    sample: {
      batch: [
        { w: 'plyometrics', pos: 'n.', meaning: '爆发力训练', note: '一种提升爆发力的训练方法' },
        { w: 'endurance', pos: 'n.', meaning: '耐力', note: '常见搭配 endurance events' },
      ],
    },
  },
  {
    id: 'title',
    title: '材料标题生成',
    where: '导入材料时自动起标题',
    temp: 0.3,
    cfg: 'script',
    sample: {
      sample: 'No one theory can explain improvements in performance, but the most important factor has been genetics.',
    },
  },
]

const AXES =
  '程度 | 频率 | 时间 | 方式 | 态度评价 | 范围 | 数量 | 因果 | 归属关系 | 具体事物 | 动作行为 | 性质状态'

export function buildPrompt(id, ctx = {}) {
  const def = PROMPT_CATALOG.find((d) => d.id === id)
  if (!def) throw new Error(`未知提示词：${id}`)
  const meta = { temperature: def.temp, cfg: def.cfg }

  if (id === 'card') {
    const system = [
      '你是英语用法教练，面向雅思 6.5–7 分的学习者。学生给出一个词组或结构和一条具体疑问，你要回答的是「这条疑问」，不是介绍这个词。',
      '第一段直接给结论，且要贴着问题：问「怎么用 / 有哪些搭配」先说共有几类用法、核心区分是什么；问「能不能 / 对不对」先回答能或不能；问「为什么」先给规则。不要用「能。」这类脱离问题的单字开头。',
      '如果问题本身的前提有误，先纠正前提，再回答。',
      '正文结构由问题决定，不要套固定模板：',
      '- 问「怎么用 / 有哪些搭配」：按义项或介词分组，每条统一写成「搭配 + 结构 + 一句例句 + 中文」；',
      '- 问「为什么是这个形式」：说明它在句中的语法角色（主谓一致、可数性、固定搭配），给规则而不是只描述现象，并配 1 组对比例句；',
      '- 问「A 和 B 有什么区别 / 能不能换」：先给可操作的判定规则（各自后接什么成分、强调什么语义），再给正误对比例句；不要用「更具体 / 更通用」这类空话代替规则；某个说法不自然就直接说，不要硬说两者都对；',
      '- 问「在句子里怎么理解」：结合上下文解释这一处的意思和指代。',
      '先判断疑问问的是哪个词、哪种词性（如 limit 作名词还是动词），只回答这个词与疑问的关系；不同词性的搭配分开列。',
      '原文上下文只用来理解这一处的意思，不要把上下文里与这个词不直接相连的成分（如句尾的 in sight）当成它的搭配。',
      '准确性优先：只给真实、常见的搭配，只列最核心的 2–4 条，不要穷举。每条注明词性，格式如「limit (n.) + to + sth」「limit (v.) + sb/sth + to + sth」。',
      '不要把某个词性的介词搭配算到另一个词性头上（例如 be limited by 是动词被动，不能写成 limits by；in terms of 是短语，不是 limit in）。',
      '某个介词或结构如果一般不与这个词连用，直接写「一般不这么说」，不要为了凑分类硬造；拿不准的宁可不写。',
      '写完后逐条自检：这个搭配在这个词性下真的成立吗？例句里的结构是否与标注一致？不成立就删掉。',
      '问题里包含几个小问，就逐个回答，用小标题或编号对应问题里的关键词。',
      '只在问题确实需要时才讲词性、可数性、及物性；与疑问无关的背景知识不要写。',
      '例句 1–3 条，雅思场景，英文后接中文；语域（口语/学术）有差别时点明。',
      '长度 150–400 字，直接、不客套；不要用「结论/拆解/为什么/例句/易错」这种固定五段式。',
    ].join('\n')
    const user = [
      `词组：${ctx.phrase}`,
      ctx.question ? `我的疑问：${ctx.question}` : '我的疑问：这个词组该怎么用？为什么是这个形式？',
      ctx.context ? `原文上下文：${String(ctx.context).slice(0, 500)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n')
    return { system, user, ...meta }
  }

  if (id === 'quiz') {
    const system = [
      '你在给雅思 6.5–7 分学习材料出复习题。只输出 JSON 数组，不要 Markdown 代码块、不要解释。',
      '单选题：{"type":"mc","question":"题干","options":["选项1","选项2","选项3","选项4"],"answer":"A","quote":"原文依据原句","analysis":"一句解析"}',
      '判断题：{"type":"tf","question":"判断题干","options":["T","F"],"answer":"T","quote":"原文依据原句","analysis":"一句解析"}',
      '硬性要求：mc 恰好 4 个选项，只有一个正确，三个干扰项要似是而非、长度与正确项相近，禁用「以上都对」「以上都不对」，选项不得重复；',
      'tf 的 options 必须是 ["T","F"]，answer 只能是 T 或 F；answer 字母尽量分散（A/B/C/D 各位置出现次数相近）；',
      'quote 必须逐字取自正文原句，不改词、不拼接、用省略号截断也要保证截断前后都是原文；不要出与文章无关的常识题。',
      '语言：英文文章默认英文题干 + 英文选项，一篇里不要混用中文题干；analysis 统一用中文一句话解析。',
    ].join('\n')
    const n = Number(ctx.n) || 8
    const user = `文章：${ctx.title}\n\n正文：\n${ctx.body}\n\n本篇词条（优先围绕这些出题，考词义与搭配；释义为空的忽略）：\n${ctx.words || '（暂无）'}\n\n一共出 ${n} 题：mc ${Math.ceil(n / 2)} 题、tf ${Math.floor(n / 2)} 题。正文中带「…」处是为控制长度做的截断，只依据可见内容出题，不要补写后文。`
    return { system, user, ...meta }
  }

  if (id === 'fillWord') {
    const system = [
      '你是雅思词汇助手，面向雅思 6.5–7 分学习者。严格输出 JSON，不要解释或代码块。',
      '结构：{"pos":"n","meaning":"该词在此上下文里的中文短义，≤12字","note":"搭配或同义替换，≤50字"}',
      'pos 只能取其一：n | v | adj | adv | phrase（多词组合写 phrase）；三个字段都要给。',
      'meaning 写本句语境里实际指的那个具体意思，不要写单词的通用词典义。',
      '若该词在文中是专有名词的一部分（机构、组织、赛事名，常大写开头），meaning 写这个专有名词整体的中文，例如 International Athletic Federation → 国际体育联合会。',
      'meaning 不要句子、不要音标、不要缩写解释。',
    ].join('\n')
    const user = `词：${ctx.word}\n材料：${ctx.title || ''}\n上下文：${String(ctx.context || '').slice(0, 400)}`
    return { system, user, ...meta }
  }

  if (id === 'wordCore') {
    const system = [
      '你是词典编辑。只输出 JSON：{"pos":"n","core":"中文词典义"}，不要解释、不要代码块。',
      'core 固定 1–2 个义项，按常用度排序，用「；」分隔，每条 2–5 个汉字，只写中文。',
      '示例：federation → {"pos":"n","core":"联邦；联合会"}；power → {"pos":"n","core":"力量；权力"}；address → {"pos":"v","core":"解决；处理"}。',
    ].join('\n')
    const user = `词：${ctx.word}`
    return { system, user, ...meta }
  }

  // 第一步：只做一件事——把这个词的释义压成一个短义，并标语义轴
  if (id === 'entryGloss') {
    const system = [
      '你在给雅思词条题库写「正确选项」。只输出 JSON：{"gloss":"中文短义","axis":"语义维度"}，不要解释、不要代码块。',
      'gloss：4–8 个汉字，名词或动词短语，像词典义项；不要句子，不要「文中指」「指的是」这类前缀，不要标点结尾。',
      `axis 只能挑一个：${AXES}。它表示这个释义落在哪条语义轴上，用于后面保证四个选项不撞车。`,
      '若原释义带着文章语境的限定（如「文中指…」），把它落到这个词本身的词典义上，不要照抄语境描述。',
    ].join('\n')
    const user = [
      `词：${ctx.word}${ctx.pos ? ` (${ctx.pos})` : ''}`,
      `释义：${ctx.meaning || '（无，按词典义给）'}`,
    ]
      .filter(Boolean)
      .join('\n')
    return { system, user, ...meta }
  }

  // 第二步：短义已定，只做一件事——配三个「不同语义轴」的干扰项
  if (id === 'entryDistract') {
    const system = [
      '你在给雅思词条选择题配干扰项。只输出 JSON：{"d":[{"zh":"干扰释义","en":"对应英文词","axis":"语义维度"}]}，不要解释、不要代码块。',
      `axis 只能挑一个：${AXES}。`,
      '整好 3 条；zh 与正确义同词性、同抽象层级、字数相近（相差不超过 2 字）。',
      'en 写这个干扰释义对应的真实英文词（单词或搭配），拼写正确、与 zh 对得上；不确定就换更有把握的，不要编造。',
      '【硬约束·维度错开】三条的 axis 必须两两不同，且都不等于正确义的 axis。同一维度上只换程度高低（明显/显著/大幅/略微 之间的差别）的释义一律不合格。',
      '反面例子：appreciably = 明显地（axis=程度），给「显著地」「相当大地」「可察觉地」三项全废；合格做法是换维度：偶尔地（频率）、公开地（方式）、自愿地（态度评价）。',
      '干扰项必须「明显错」：放回原句里读者要立刻觉得不对劲，而不是「也说得通」；不能出现「以上都对」「文中没有提到」这类元描述。',
    ].join('\n')
    const avoid = Array.isArray(ctx.avoid) ? ctx.avoid : []
    const user = [
      `词：${ctx.word}${ctx.pos ? ` (${ctx.pos})` : ''}`,
      `正确义：${ctx.gloss}（axis=${ctx.axis || '未标'}）`,
      avoid.length
        ? `上一轮不合格，这次不得再用这些维度：${avoid[0].usedAxis.join('、') || '同上'}；不得再用这些释义：${avoid[0].usedZh.join('、') || '—'}`
        : '',
    ]
      .filter(Boolean)
      .join('\n')
    return { system, user, ...meta }
  }

  if (id === 'entrySentence') {
    const system = [
      '你在给雅思学习者补一个例句。只输出 JSON：{"en":"英文句子","zh":"中文译文"}，不要解释、不要代码块。',
      'en 8–20 词，学术或校园场景，句子本身要能让读者从这个上下文里猜出该词的意思；不要出现「this word means」这类元描述。',
      '词若是搭配，整条要用进去；时态、单复数要和句子一致。',
      'zh 是该句的中文翻译，≤40 字。',
    ].join('\n')
    const user = [
      `词：${ctx.word}${ctx.pos ? ` (${ctx.pos})` : ''}`,
      `词义：${ctx.gloss || ''}`,
      ctx.title ? `材料主题：${ctx.title}` : '',
    ]
      .filter(Boolean)
      .join('\n')
    return { system, user, ...meta }
  }

  if (id === 'entryExplain') {
    const system = [
      '你是雅思词汇教练。学生在词条选择题答完后主动点开解析，你要把「这个词」和「这几个选项」讲清楚，不是复述释义。',
      '只输出 Markdown 正文，150–250 字，不要一级标题、不要寒暄、不要结尾总结。',
      '按三块写，每块一句话标题用加粗（**…**）：',
      '**在这句里**：给正确义一句话，并点明它在这句上下文里具体指什么（不要翻译整句）。',
      '**其他选项**：逐个一行，写成「干扰项中文（对应英文）— 它实际是什么意思」，每条不超过 20 字；除非学生选错了，否则不要额外批评。',
      '**记住它**：1 条最有用的搭配或近义辨析（写清介词/结构），再接 1 个雅思场景例句，英文后接中文。',
      '准确性优先：拿不准的搭配不要写；不要编造词源。',
    ].join('\n')
    const opts = (ctx.options || []).map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join('\n')
    const user = [
      `词：${ctx.word}${ctx.pos ? ` (${ctx.pos})` : ''}`,
      `正确义：${ctx.gloss || ''}`,
      ctx.context ? `原文：${String(ctx.context).slice(0, 320)}` : '',
      `选项：\n${opts}`,
      ctx.picked ? `学生选了：${ctx.picked}${ctx.picked === ctx.answer ? '（答对）' : '（答错）'}` : '',
    ]
      .filter(Boolean)
      .join('\n\n')
    return { system, user, ...meta }
  }

  if (id === 'outline') {
    const ids = ctx.ids || []
    const system = [
      '你是雅思阅读教研助手。通读全文，只输出 JSON 骨架，不要翻译。',
      '结构：{"type":"文体","paragraphs":[{"id":1,"role":"段落作用","gist":"本段一句话要点（≤25字）"}],"terms":[{"en":"英文术语","zh":"统一中文译法"}]}',
      'type 取其一：说明文 | 议论文 | 调研报告 | 新闻报道 | 人物专访 | 其他；role 取其一：引言 | 背景 | 论点 | 例证 | 结论 | 过渡。',
      `paragraphs 必须覆盖全部 ${ids.length} 个 id（${ids.join(', ')}），一个不多一个不少。`,
      'terms 给 5–10 个全篇反复出现的专有名词/核心术语，用于统一译法。',
    ].join('\n')
    const user = `标题：${ctx.title}\n\n${ctx.numbered}`
    return { system, user, ...meta }
  }

  if (id === 'translate') {
    const heading = Boolean(ctx.heading)
    const system = [
      '你是雅思阅读译者。只处理给定这一段，输出 JSON：{"theme":"本段中文小标题（≤12字）","zh":"本段完整中文翻译"}',
      '规则：不合并、不跳过、不扩写别的段落；术语按术语表；数字、人名、机构名照实。',
      'zh 必须是通顺中文：除人名、机构名、作品名可保留英文原名外，其余一律译成中文；不许整段或整句照抄英文，不许留下 an emeritus professor of 这类未译短语，one third、U.S. runners 这类也要译成“三分之一”“美国运动员”。',
      heading
        ? '本段是标题或标签：zh 只给该标题的中文译名，theme 留空字符串，禁止补成句子。'
        : '完整翻译本段所有句子，一句不漏；中文译文长度约为英文词数的 1.5–2.5 倍（按汉字计）。',
    ].join('\n')
    const user = [
      `文章：${ctx.title || ''}`,
      ctx.skeleton ? `全文骨架：\n${ctx.skeleton}` : '',
      ctx.glossary ? `术语表：\n${ctx.glossary}` : '',
      ctx.prevText ? `上一段结尾（仅供衔接，别翻译）：…${String(ctx.prevText).slice(-120)}` : '',
      `本段（第 ${ctx.pid || 1} 段）原文：\n${ctx.text}`,
    ]
      .filter(Boolean)
      .join('\n\n')
    return { system, user, ...meta }
  }

  if (id === 'extract') {
    const perPara = Number(ctx.perPara) || 0
    const system = [
      `你是雅思词汇助手，面向雅思 6.5–7 分学习者。只从本段挑 ${perPara ? `约 ${perPara} 个` : '2–4 个'}对雅思有用的词或搭配，输出 JSON：`,
      '{"vocab":[{"word":"原文中逐字出现的词形","pos":"n","meaning":"中文短释义≤12字","note":"搭配/同义替换≤50字","category":"word"}]}',
      'word 必须与本段原文逐字一致，不要还原词形；不超过 3 个词、24 个字符；不含逗号、分号、冒号、括号；',
      'pos 只能取其一：n | v | adj | adv | phrase；category 只能取其一：word | collocation。',
      '不要整句解释；跳过已有词条。',
    ].join('\n')
    const user = [
      `原文：\n${ctx.text}`,
      ctx.zh ? `译文：\n${ctx.zh}` : '',
      ctx.taken && ctx.taken.length ? `已有：${ctx.taken.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join('\n\n')
    return { system, user, ...meta }
  }

  if (id === 'script') {
    const system = [
      '你在给雅思 6.5–7 分考生做「耳朵听的词汇讲解」，输出会被 TTS 直接朗读，所以必须是能顺口读出来的口语，不是词典条目。',
      '只输出 JSON 数组，每项：{"w":"原词","zh":"中文讲解","en":"英文例句","zh2":"例句中文翻译"}。',
      'zh 固定写成 2 到 3 句、40 到 70 字：第一句「这个词是<中文词性>，意思是<核心义>」；第二句说明雅思里怎么用，比如常见搭配、同义替换或使用场景；第三句可选，给一句记忆点。',
      'zh 正例：「这个词是名词，意思是耐力，常见搭配是耐力项目，也可以说持久力，用来形容长时间坚持的能力。」',
      'zh 禁止：以「就像」「例如原文」「在文中指」开头；照抄释义原文；出现 adj、adv、n、v、vt、vi 等词性缩写（一律写形容词、副词、名词、动词、及物动词、不及物动词）；出现音标、括号、斜杠、CEFR、AWL；不要顿号堆叠。需要举例英文搭配时可以直接写英文词组。',
      'en 写一个 8 到 14 词的自然英文例句，不含缩写、音标、括号或特殊符号。zh2 用通顺中文翻译这句例句。',
      '不要编造词义；拿不准就按给定释义改写。',
    ].join('\n')
    const user = JSON.stringify(
      (ctx.batch || []).map((it) => ({ w: it.word || it.w, pos: it.pos || '', meaning: it.meaning || '', note: it.note || '' })),
    )
    return { system, user, ...meta }
  }

  if (id === 'title') {
    const system = [
      '你在给雅思学习材料起标题。只输出标题本身，不加引号、不加解释、不加编号。',
      '规则：正文以中文为主时，必须输出 8 到 18 字的中文标题，严禁输出英文；正文以英文为主时，输出 4 到 8 个词的英文标题，实词首字母大写。',
      '示例：中文正文 → 替代疗法课程在澳洲的兴起；英文正文 → Academic Counselling for Overseas Students。',
      '标题要概括主题，不要出现 Q1、Paragraph、Section 这类标记。',
    ].join('\n')
    return { system, user: String(ctx.sample || ''), ...meta }
  }

  if (id === 'quickAsk') {
    const system = [
      '你是英语学习助手，学生在读一篇英文文章（多为雅思真题）时随手提问，你要回答他这一个具体疑问，而不是介绍某个话题。',
      '第一行直接给结论，不要「这是个好问题」「简单来说」这类开场白。',
      '正文控制在 2 到 4 条要点，能三行说清就不要写五段。',
      '必须用中文作答，只有词条、搭配和例句保留英文；不要整段用英文回答。',
      '问用法：给可执行的规则与正误对比例句；问为什么是这个形式：说明它在句中的语法角色和规则；问某处在文中什么意思：先引原文片段再解释；问概念：一句话定义加一个例子。',
      '只用 Markdown 的短列表、粗体和行内代码，不要一级标题，不要结尾总结段。',
      '拿不准就直接说拿不准，不要编造词义、搭配或事实。',
      '学生若给了「选中原文」，解释要落在这一处上下文上；若给了「此前对话」，接着上文回答，不要重复已经说过的内容。',
    ].join('\n')
    const parts = [`文章：${ctx.title || '（未提供）'}`]
    if (ctx.selection) parts.push(`选中原文：${ctx.selection}`)
    if (ctx.history) parts.push(`此前对话：\n${ctx.history}`)
    parts.push(`我的问题：${ctx.question || ''}`)
    return { system, user: parts.join('\n\n'), ...meta }
  }

  throw new Error(`未知提示词：${id}`)
}

// 朗读稿硬指标校验（对应 script 提示词：zh 2–3 句 40–70 字、en 8–14 词；上下限留了容差）。
// 返回问题描述，空字符串表示通过。插件与 CLI 共用。
export function scriptIssue(row) {
  if (!row) return '空条目'
  const zh = String(row.zh || '').trim()
  const en = String(row.en || '').trim()
  if (!zh) return 'zh 为空'
  if (!en) return 'en 为空'
  const zhLen = zh.replace(/\s+/g, '').length
  if (zhLen < 25 || zhLen > 95) return `zh 长度 ${zhLen} 超出 40–70 字`
  if (/(^|[^A-Za-z])(adj|adv|prep|conj|pron|vt|vi)(?![A-Za-z])/i.test(zh)) return 'zh 含词性缩写'
  const words = en.split(/\s+/).filter(Boolean).length
  if (words < 5 || words > 20) return `en 词数 ${words} 超出 8–14 词`
  return ''
}