/** 웹 앱 진입점. 화면에서 부르는 함수는 api 로 시작하고, 내부 함수는 _ 로 끝난다. */
function doGet() {
  return HtmlService.createTemplateFromFile('index').evaluate()
    .setTitle('공문 처리 도우미')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function include(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}
