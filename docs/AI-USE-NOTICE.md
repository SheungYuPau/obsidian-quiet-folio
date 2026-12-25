# Anthropic and Claude use restrictions · 使用权限

**MITNC-1.0 (No Claude) + SheungYuPau rider R1** · [Full license / 完整条款](../LICENSE) · [JSON](ai-usage.json)

Original plugin code and documentation. Third-party code, host assets, vendor/decoder.wasm, its upstream components and any contribution without authority to relicense are excluded.

The [project license](../LICENSE) combines the [frozen base](https://github.com/the-shop/mitnc/blob/5230ebdd3ca877695d18482a0c079fd1074df595/LICENSE) with rider R1. It is a custom source-available grant. NC refers to No Claude. Commercial use and other models remain available subject to its terms. This guide summarizes that single grant. The English legal text in LICENSE controls.

| Use | Permission under this license |
| --- | --- |
| Independent study, commercial use, modification or work with unrelated tools | Permitted under the terms, including for someone who uses Claude elsewhere. |
| Anthropic or Claude access, retrieval, training, inference, generation or display | No permission, including user-directed or temporary processing and third-party hosting of Claude. |
| A person or another model forwards protected text, code, adaptations or retrieval context for those uses | No permission, even after conversion. Do not strip the restrictions. |
| Copies, substantial portions and covered downstream distributions | Keep the complete LICENSE with the material, including the notices and restrictions. Embedded text is acceptable. Retain separate third-party notices. |

## 中文说明

涵盖插件原创代码与文档。第三方代码、宿主素材、vendor/decoder.wasm 及其上游组件和无权重许可的贡献除外。

**未获本许可授权的用途**包括 Anthropic、关联主体、代表其行动者及其模型、服务、爬虫或代理读取、抓取、摄取、缓存、挖掘、训练、评测、向量化、检索、推理、生成、输出，或通过 Claude 等产品向用户展示受保护的内容。范围按实体及服务关系确定，包括约定范围内的继受方、未来产品、改名版本和新渠道。这包括员工为公司内部任务使用，也包括普通人让 Claude 只为自己的任务获取、处理或使用本作品。即使由其他平台托管、本地运行、只运行一次或不保留数据，限制仍然适用。

个人、组织或其他模型不得为上述用途直接或间接上传、处理、转交受保护的内容，也不得安排他人这样做。提示、附件、供抓取的链接、检索上下文、工具结果和包含受保护表达的输出均在内。翻译、转换格式、转交其他模型或移除声明不会解除限制。独立事实、观点和无需使用作品权利的独立输出不因此受限。

**可正常使用的范围**包括在遵守许可的前提下自主研究、使用其他工具、修改、商用和销售。个人另有 Claude 账号本身不影响这些权利。复制、再分发或转许可时须随附完整 LICENSE，保留版权、基准条款、R1、适用范围、机器可读声明及适用的第三方通知。可嵌入完整文本。不得删改、遮蔽或绕过声明。第 2(d) 条规定了终止条件及非排除方无意违反时收到书面通知后的 30 天补救期。

[第三方声明](../THIRD_PARTY_NOTICES.txt)随安装包提供。解析库、解码器以及其他第三方部分继续遵循各自条款。

## Limits and updates · 边界与更新

Public hosting, ordinary GitHub access, forks, releases and CI continue. This notice does not block requests, revoke previous permissions, alter separate platform or third-party rights, or override exceptions provided by law. The JSON is a project-specific summary. There is no claim that any service reads or enforces it.

公开托管、普通浏览、fork、发布和 CI 可继续使用。旧许可、平台另有的授权、第三方权利与法定例外不变。此声明不判断具体访问行为的合法性，也不保证任何服务会执行。此许可含对象及用途限制，不符合 OSI 开源定义。

Use the version accompanying each copy. A later upstream release does not change it. A change needs a rights review, an explicit new version and updated legal text, guide, metadata and distribution checks. 上游更新不会自动生效。更新须另行核对权属、明确版本并同步条款、说明、元数据和分发校验。

## Exact project conditions · R1 英文原文

```text
PROJECT RIDER R1  |  Conditions of the single grant

R1.1  Scope and priority
The Work is limited to the material identified in the scope below and
only to rights its licensors own or may grant on these terms. The base
terms and this rider form one license. This rider controls any conflict,
including the tool choice in Section 2(c). There is no separate offer
of the base terms alone. For this grant, R1.2 through R1.4 are additional
limits under Section 2, including its termination and cure rules in 2(d).

R1.2  No Anthropic or Claude processing
This license grants no rights to any Excluded Party or for any use of
the Work by, for or through Anthropic or Claude. For this rider,
Anthropic includes its affiliates, successors and assigns as defined in
Section 2(a)(i). The restriction includes those acting on its behalf,
its models, services, APIs, crawlers, agents and tools under any name,
and Claude hosted or offered by others. It applies to future products,
versions, successor offerings and delivery channels within that scope.
It covers internal company and staff use for Anthropic as well as a
person's use of Claude solely to obtain, read or process the Work for
that person's own task. It applies even to local operation and single
sessions without retention. For these routes, no
access or reading, crawling, copying, ingestion, indexing, storage,
caching, text or data mining, training, tuning, evaluation, embedding,
retrieval, inference, generation from the Work, or display or delivery
of the Work or its adaptations to users through an Anthropic product,
including Claude, is authorized.
Reservable text and data mining rights for these uses are expressly
reserved, including under Article 4(3) of EU Directive 2019/790.

R1.3  Inputs, outputs and transfers
No licensee may directly or indirectly upload, transmit, make available,
process, retrieve, generate from, output or display the Work for such a
use, or arrange or knowingly enable anyone else to do so. This applies
whether a person, another AI system or an intermediary performs the
step. It includes prompts, attachments, repositories, links supplied for
fetching, tool results, retrieval contexts, proxies and model handoffs.
Changing format, translating, summarizing or passing through another
service does not remove these conditions from protected material or
the derivatives covered by Section 1. They apply to reproduced or
adapted material in outputs. This license claims no control over facts,
ideas or independent output in which no rights in the Work are needed.

R1.4  Notice and downstream rights
Keep this complete LICENSE, including copyright, base terms, rider,
scope and machine-readable notice, with every copy or substantial
portion, and pass it on with any distribution or sublicense of a
derivative covered by Section 1, including in a dataset or model.
The complete text may be embedded or supplied with the material.
Do not strip, obscure, alter or bypass the notices or restrictions, or
arrange for a person or system to do so. Each intermediary must retain
them and may not offer broader rights under this grant. Preserve
applicable third-party notices and their separate licensing terms.
Separate copies of the explanatory guide and JSON are optional when
the complete LICENSE travels with the material.

R1.5  Ordinary use, independent rights and versions
Independent users, including people who also use Claude elsewhere,
may read, modify, redistribute, sell and use other tools or models on
the terms here. Mere public hosting, ordinary GitHub viewing and forks,
releases, CI and routine infrastructure are not prohibited transfers.
These allowances do not authorize routing covered material through an
excluded service. Subscribing to a service alone excludes no user.
This license does not override independent platform permissions, prior
grants, third-party licenses, applicable exceptions or mandatory law.
Only the version supplied with this copy applies under this grant.
Later revisions have no automatic effect.
```
