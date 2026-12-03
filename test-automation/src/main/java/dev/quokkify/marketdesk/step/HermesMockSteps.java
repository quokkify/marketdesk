package dev.quokkify.marketdesk.step;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;

import dev.quokkify.marketdesk.model.AccountPojo;
import dev.quokkify.marketdesk.model.ChatCompletionPojo;
import dev.quokkify.marketdesk.model.ChatCompletionPojo.SeoRecommendation;
import dev.quokkify.marketdesk.model.MockServerExpectationPojo;
import dev.quokkify.marketdesk.model.MockServerVerificationPojo;
import dev.quokkify.marketdesk.model.OlxSearchPagePojo;
import dev.quokkify.marketdesk.service.AiUsageService;
import dev.quokkify.marketdesk.service.HermesMockService;
import dev.quokkify.marketdesk.verification.HermesMockVerification;
import dev.quokkify.step.ApiSteps;
import dev.quokkify.util.Waiter;

import io.qameta.allure.Step;
import io.restassured.path.json.JsonPath;
import io.restassured.response.ValidatableResponse;
import org.apache.http.HttpStatus;

// Canned answers of the stand's MockServer: the Hermes research profile, addressed per product name and graph node;
// the buyer-queries call of the main profile, addressed per product name; and synthetic OLX search pages, addressed
// per query. Each test uses its own product name and query, so parallel tests never share an answer. Nothing here
// clears the mock: other tests' answers stay in place. The listing SEO answers follow the same convention, addressed
// per product id; only the main profile's probe answers are removed again, because they switch the whole app.
public class HermesMockSteps extends ApiSteps<HermesMockVerification> {

  private static final String ANSWERS = "hermes/research/";
  private static final String IDENTIFY = "identify";
  // The search the listing response tests read: 966 adverts on 25 pages of 40 organic cards.
  private static final int SEARCH_TOTAL = 966;
  private static final int SEARCH_PAGES = 25;
  private static final int CARDS_PER_PAGE = 40;
  private static final int OTHERS_BEFORE_OWN_ON_PAGE_2 = 16;
  private static final long FIRST_OTHER_ADVERT_ID = 100_000_001L;
  private static final String NO_PAGE = "";
  // The app caches the main profile's health probe for 60 s, so a switch shows after at most that long.
  private static final Duration PROBE_SWITCH_TIMEOUT = Duration.ofSeconds(90);
  private static final Duration PROBE_POLL_INTERVAL = Duration.ofSeconds(2);
  private static final String ACTIVE_PROVIDER = "data.activeProvider";
  private static final String HERMES = "hermes";
  private static final String OFFLINE = "offline";
  private static final String SELLER_DATA_START = "<seller_data>";
  private static final String SELLER_DATA_END = "</seller_data>";

  private final HermesMockService service = new HermesMockService();
  private final AiUsageService statusService = new AiUsageService();

  public HermesMockSteps() {
    this.verification = new HermesMockVerification();
  }

  @Step("The research node {node} answers {fixture} for {productName}")
  public void answer(String productName, String node, String fixture) {
    register(MockServerExpectationPojo.researchAnswer(node, productName, HttpStatus.SC_OK, read(fixture)));
  }

  // Expectations match in creation order, so a later answer for the same node takes over after this one.
  @Step("The research node {node} answers {fixture} once for {productName}")
  public void answerOnce(String productName, String node, String fixture) {
    register(MockServerExpectationPojo.researchAnswer(node, productName, HttpStatus.SC_OK, read(fixture)).once());
  }

  @Step("The research identifies {productName} as the recorded projector")
  public void answerIdentify(String productName) {
    answer(productName, IDENTIFY, "identify.json");
  }

  @Step("Every research tier answers with anchors for {productName}")
  public void answerAllTiers(String productName) {
    answer(productName, "sameModelUsed", "same-model-used.json");
    answer(productName, "lastNewPrice", "last-new-price.json");
    answer(productName, "substitutesNew", "substitutes-new.json");
    answer(productName, "substitutesUsed", "substitutes-used.json");
  }

  @Step("Ask the mock whether the research node {node} was called {count} times for {productName}")
  public ValidatableResponse checkCalls(String productName, String node, int count) {
    return service.verify(MockServerVerificationPojo.researchCalls(node, productName, count));
  }

  @Step("Hermes proposes the buyer query {query} for {productName}")
  public void answerQueries(String productName, String query) {
    register(MockServerExpectationPojo.queriesAnswer(productName, HttpStatus.SC_OK,
        ChatCompletionPojo.queries(List.of(query)).toJson()));
  }

  @Step("Hermes proposes the title {title} for product {productId}")
  public void answerSeoTitle(String productId, String title) {
    answerSeo(productId, List.of(SeoRecommendation.title(title)));
  }

  @Step("Hermes proposes the title {title} and the description {description} for product {productId}")
  public void answerSeoCopy(String productId, String title, String description) {
    answerSeo(productId, List.of(SeoRecommendation.title(title), SeoRecommendation.description(description)));
  }

  // The main profile has no probe answers on the stand, so every AI call but the buyer-queries one runs on the
  // offline heuristics. The listing SEO call reaches the mock only while the probe answers; the switch is global,
  // so only a class whose tests are all @Sequential may make it, once, and take the profile offline again after.
  @Step("The main Hermes profile answers its health probe and the app routes AI calls to it")
  public void bringMainProfileOnline(AccountPojo account) {
    MockServerExpectationPojo.mainProfileProbe().forEach(this::register);
    awaitActiveProvider(account, HERMES);
  }

  // Each clear is attempted even when the other one fails, and the wait for the offline heuristics always runs: a
  // stand left online sends the AI calls of every later test to the mock. The account may be null when the online
  // switch failed before a session existed; the clears still run, and the step then fails because it cannot confirm.
  @Step("The main Hermes profile stops answering its health probe and the app is back on the offline heuristics")
  public void takeMainProfileOffline(AccountPojo account) {
    RuntimeException clearFailure = null;
    for (MockServerExpectationPojo.HttpRequest probe : List.of(MockServerExpectationPojo.HttpRequest.mainProfileModels(),
        MockServerExpectationPojo.HttpRequest.mainProfileToolsets())) {
      try {
        verification.isCleared(service.clearExpectations(probe));
      } catch (RuntimeException | AssertionError e) {
        clearFailure = clearFailure == null ? new IllegalStateException("Could not clear a main profile probe answer", e)
            : clearFailure;
      }
    }
    if (account == null) {
      throw new AssertionError("No session to confirm the switch back: the stand's main Hermes profile may still be"
          + " online; later tests that expect offline heuristics will fail", clearFailure);
    }
    try {
      awaitActiveProvider(account, OFFLINE);
    } catch (RuntimeException e) {
      throw new AssertionError("The stand's main Hermes profile is still online; later tests that expect offline"
          + " heuristics will fail", e);
    }
    if (clearFailure != null) {
      throw clearFailure;
    }
  }

  // The agent input is the JSON inside the <seller_data> block of the user message.
  @Step("Read what the listing SEO agent was sent in call {call} for product {productId}")
  public JsonPath seoInput(String productId, int call) {
    ValidatableResponse requests = service.retrieveRequests(MockServerExpectationPojo.HttpRequest.seoCall(productId));
    verification.hasAtLeastRequests(requests, call);
    String prompt = requests.extract().path("[%d].body.json.messages.find { it.role == 'user' }.content"
        .formatted(call - 1));
    return JsonPath.from(prompt.substring(prompt.indexOf(SELLER_DATA_START) + SELLER_DATA_START.length(),
        prompt.lastIndexOf(SELLER_DATA_END)));
  }

  // Page 1: 40 organic cards of other sellers. Page 2: 16 more, then the advert itself, the 57th organic card.
  // The app stops paging once it found the advert, so it reads exactly these two pages.
  @Step("The OLX search for {query} shows advert {advertId} as the 17th organic card of page 2")
  public void showAdvertOnSecondSearchPage(String query, String advertId) {
    register(MockServerExpectationPojo.searchPageAnswer(query, 2, HttpStatus.SC_OK,
        OlxSearchPagePojo.pageEndingWith(SEARCH_TOTAL, SEARCH_PAGES, FIRST_OTHER_ADVERT_ID + CARDS_PER_PAGE,
            OTHERS_BEFORE_OWN_ON_PAGE_2, advertId).toHtml()));
    register(MockServerExpectationPojo.searchPageAnswer(query, 1, HttpStatus.SC_OK,
        OlxSearchPagePojo.page(SEARCH_TOTAL, SEARCH_PAGES,
            OlxSearchPagePojo.otherAdverts(FIRST_OTHER_ADVERT_ID, CARDS_PER_PAGE)).toHtml()));
  }

  @Step("Hermes proposes {query} for {productName} and the OLX search shows advert {advertId} at organic position 57")
  public void answerSearchWithAdvertDeepInResults(String productName, String query, String advertId) {
    answerQueries(productName, query);
    showAdvertOnSecondSearchPage(query, advertId);
  }

  @Step("Every OLX search page for {query} answers {statusCode}")
  public void failSearch(String query, int statusCode) {
    register(MockServerExpectationPojo.searchPageAnswer(query, 1, statusCode, NO_PAGE));
  }

  @Step("Ask the mock whether the buyer-queries call was made {count} times for {productName}")
  public ValidatableResponse checkQueriesCalls(String productName, int count) {
    return service.verify(MockServerVerificationPojo.queriesCalls(productName, count));
  }

  @Step("Ask the mock whether the OLX search for {query} was requested {count} times")
  public ValidatableResponse checkSearchRequests(String query, int count) {
    return service.verify(MockServerVerificationPojo.searchRequests(query, count));
  }

  private void answerSeo(String productId, List<SeoRecommendation> recommendations) {
    register(MockServerExpectationPojo.seoAnswer(productId, HttpStatus.SC_OK,
        ChatCompletionPojo.seo(recommendations).toJson()));
  }

  private void awaitActiveProvider(AccountPojo account, String provider) {
    Waiter.awaitCondition(
        () -> provider.equals(statusService.getStatus(account.token()).extract().path(ACTIVE_PROVIDER)),
        "the app routes AI calls to " + provider, PROBE_SWITCH_TIMEOUT, PROBE_POLL_INTERVAL);
  }

  private void register(MockServerExpectationPojo expectation) {
    verification.isAnswerRegistered(service.createExpectation(expectation));
  }

  private static String read(String fixture) {
    try (InputStream stream = HermesMockSteps.class.getClassLoader().getResourceAsStream(ANSWERS + fixture)) {
      if (stream == null) {
        throw new IllegalArgumentException("No research answer fixture " + ANSWERS + fixture);
      }
      return new String(stream.readAllBytes(), StandardCharsets.UTF_8);
    } catch (IOException e) {
      throw new UncheckedIOException("Cannot read research answer fixture " + fixture, e);
    }
  }
}
