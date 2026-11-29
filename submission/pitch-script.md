# TrustSense pitch script: 3 minutes + 2 minutes Q&A

Ten slides. The text below is the speaker notes of the deck, word for word: slides 1, 2 and 5 to 7 are the notes of the team's
PowerPoint file (`TrustSense_pitch.pptx`), slides 3, 4 and 8 to 10 are the notes of `deck/custom/s3.html`, `s4.html`, `s8.html`, `s9.html`, `s10.html`.
The same text is in the speaker notes of `TrustSense-pitch.pptx` and behind the `N` key in the web deck (`T` shows a timer).

Each slide animates by itself and then holds on its final frame; start speaking as it starts. "Animation" in the table is
how long the slide moves, which must be shorter than the time you speak over it (slide 7 plays the two recordings for 14 s, then holds).

| # | Slide | Speaking slot | Animation |
|---|---|---|---|
| 1 | TRUSTSENSE | 0:00–0:12 | 10 s |
| 2 | THE DASHBOARD BELIEVES EVERY NUMBER | 0:12–0:35 | 8 s |
| 3 | NOT JUST A RISK DASHBOARD | 0:35–1:05 | 10 s |
| 4 | WHAT IS NEW, AND WHO NEEDS IT | 1:05–1:25 | 10 s |
| 5 | TESTED AGAINST TAMPERING | 1:25–1:55 | 10 s |
| 6 | EU SPACE DATA UNDER THE HOOD | 1:55–2:15 | 10 s |
| 7 | DEMONSTRATION | 2:15–2:30 | 14 s |
| 8 | BUSINESS MODEL AND ROADMAP | 2:30–2:43 | 10 s |
| 9 | POTENTIAL CUSTOMERS IN BULGARIA | 2:43–2:52 | 8 s |
| 10 | THE TEAM AND OUR ASK | 2:52–3:00 | static, editable in PowerPoint |

Slides 8 and 9 hold more than their slots allow (13 and 9 seconds). Say one sentence per block and let the slide show the rest.

## Script

**1. TRUSTSENSE** (0:00–0:12)
Hook. 25 юли 2025: пожар в долината на Струма, Copernicus EMS активира EMSR822. В такъв ден операторът има няколко екипа и минути да реши къде да ги прати. Решава по таблото. А таблото вярва на всяко число. Ние сме TrustSense: проверяваме сензора, преди да повярваме на алармата.

**2. THE DASHBOARD BELIEVES EVERY NUMBER** (0:12–0:35)
Проблем. При горещина, пожар или буря екипите са малко. Замръзнал сензор, копирано показание или изместен часовник могат да скрият истинска повреда или да пратят екип за нищо, точно когато екипите не стигат. Никой не проверява данните от земята, а Copernicus вече гледа същото място. Вдясно: Sentinel-2 dNBR, 540 ha изгоряла площ в нашия прозорец от 24 km около парка в долината на Струма (наш анализ, 28 юли 2025).

**3. NOT JUST A RISK DASHBOARD** (0:35–1:05)
Решение. Не сме поредното табло за риск. Три източника за едно и също място: IoT сензори на земята с показания всяка минута; сателити - Copernicus и Galileo; и хора - доклади от оператори и граждани. Сливаме ги и ги валидираме: всяко число се проверява спрямо останалите, преди да се брои. Четири проверки: произход, живост, физика и съгласие. Само проверените сигнали вдигат аларма: OK, WATCH, INSPECT или ACT. Всяка аларма идва с подписан Trust Report. Вдясно: картата ни на Габрово и Дряново, 13 флага, всеки със сателитните пиксели зад него.

**4. WHAT IS NEW, AND WHO NEEDS IT** (1:05–1:25)
Иновация и пазар. Днес: един източник, на който се вярва на доверие; земните данни проверяват сателита; алармата идва без обяснение. TrustSense: три източника, проверени кръстосано; сателитът проверява земята; алармата идва с подписано доказателство. Кой има нужда: оператори на соларни и вятърни паркове - по-малко напразни излизания на екипи; мрежови оператори - данни, които могат да защитят; застрахователи и одитори - доказателство зад всяко решение; гражданска защита - проверени данни при криза. Клиентите са наша хипотеза, която пилотът ще провери.

**5. TESTED AGAINST TAMPERING** (1:25–1:55)
Резултати. 15 тестови седмици на симулиран парк при реално време от ERA5. TrustSense намира 59 от 60 повреди от 5 K, колкото калибрираният baseline, и алармира също толкова рано. Нула фалшиви аларми при нормална работа. В 30 седмици с четири атаки върху данните: 0 фалшиви аларми за екип срещу 23 за baseline и 77 без проверките за доверие. Когато копие подмени показанията на вече алармиран повреден инвертор, ние пазим алармата в 30 от 30 случая, baseline - в 0. Казваме и какво не хващаме: копие, маскирано с шум от 0,5 K или повече, и отместване на единиците с +1 до +10 K.

**6. EU SPACE DATA UNDER THE HOOD** (1:55–2:15)
EU Space. ERA5 от Copernicus Climate Change Service е физичната референция за всеки сензор. Sentinel-3 SLSTR дава топлината на терена, Sentinel-2 дава индексите зад флаговете на картата: влага, вода, растителност и изгорели площи. Проверяваме подписаната следа на всеки продукт през CDSE Traceability. Copernicus EMS дава контекста на пожара, Copernicus DEM - релефа. Следва: Galileo OSNMA като независим часовник за сензорите.

**7. DEMONSTRATION** (2:15–2:30)
Демо. Вляво: от глобуса до картата на България, heatmap от сателити, сензори и хора, после Sentinel слоевете зад флаговете: true colour, NDMI, NDVI, ΔNDWI при наводнението и dNBR за пожара в Струма. Вдясно: мобилната версия. Човек на терена натиска Report a signal, посочва мястото, описва какво вижда; сигналът е "awaiting validation", докато не го потвърдят Sentinel-2 и времето, и тогава влиза в картата като потвърден. Двете анимации се въртят сами в цикъл, без клик.

**8. BUSINESS MODEL AND ROADMAP** (2:30–2:43)
Бизнес модел и пътна карта. Три нива. Безплатно: публичното демо, в което се преиграва скрита повреда на инвертор, и мобилното приложение за подаване на сигнали от терена. Платен пилот: 3000 евро еднократно, осем седмици на един соларен парк. Абонамент: 6000 евро на обект годишно, подписани аларми за дежурния екип. Цели за 12 месеца: месец 1 - O&M партньор и един парк дава достъп до данни; месец 3 - завършен осемседмичен пилот; месец 6 - втори парк и първи годишен договор; месец 12 - общо три платени пилота, два абонирани обекта, 12 000 евро ARR. Търсим един български соларен оператор за първия платен пилот.

**9. POTENTIAL CUSTOMERS IN BULGARIA** (2:43–2:52)
Потенциални клиенти в България. Първият ни избор за соларен пилот е Enery Bulgaria: центърът за мониторинг в Пловдив и полевият екип в Караджалово; преиграваме алармите на инверторите и ги сверяваме с работните поръчки на екипа. Sunterra RE: парк от 9,6 MW в Плевен, близък по размер до нашето демо от 10 MW - мерим посещенията на място, които могат да се спестят. Tenevo Solar Technologies: централа от 242 MW в Тенево - маркираме замръзнали показания при промяна на слънцето и ги проверяваме в дневниците на обекта. След соларните пилоти: екипът „Язовири и каскади" на НЕК следи 46 язовира; бихме предложили изпитание на язовир, в което показанията на водомерите се сравняват с валежите и сателитните наблюдения на наводнения.

**10. THE TEAM AND OUR ASK** (2:52–3:00)
Екипът. Ivana Bazhdarova: софтуер и наблюдение на Земята. Martin Stefanov: киберсигурност и физика. Georgi Georgiev: военно дело и телекомуникации. Emil Dimitrov: военно дело и киберсигурност. Nikolay Ivanov: бизнес. Нашата молба: дайте ни един обект със сензори и един спорен случай. Благодарим!

*Slide 10 was edited by hand in `TrustSense-pitch.pptx` (five people with their roles; the ask, the "next" line, the QR codes and the disclaimer are no longer on the slide). The paragraph above follows that edited slide. The speaker notes inside the PPTX for slide 10 and `deck/custom/s10.html` still hold the earlier text.*

## Still to fill in

- Nothing on slide 1: the team number (1) is set in `deck/custom/replace.json`.
- Do not rebuild before copying the hand-edited slide 10 into `deck/custom/s10.html`: a rebuild overwrites `TrustSense-pitch.pptx`, including slide 10.
