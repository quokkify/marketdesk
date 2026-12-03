package dev.quokkify.marketdesk.test.api;

import dev.quokkify.annotation.Sequential;
import dev.quokkify.marketdesk.model.AccountPojo;
import dev.quokkify.marketdesk.model.OlxSearchPagePojo;
import dev.quokkify.marketdesk.model.ProductListingPojo;
import dev.quokkify.marketdesk.model.ProductRequestPojo;
import dev.quokkify.marketdesk.test.BaseTest;

import io.restassured.path.json.JsonPath;
import io.restassured.response.ValidatableResponse;
import org.testng.annotations.AfterClass;
import org.testng.annotations.BeforeClass;
import org.testng.annotations.Test;

// The listing SEO guard rails and search evidence over the real stack, with the SEO agent answered by the mock. The
// SEO call reaches the mock only while the main Hermes profile answers its health probe, which switches every AI call
// of the app at once. So every test here is @Sequential, and the class switches the profile online once before its
// tests and offline once after them, whatever their outcome. Each SEO answer is addressed by product id (the call's
// session key), so tests never share one.
public class ListingSeoHermesTest extends BaseTest {

  private static final String INFO = "info";
  private static final String NEEDS_HUMAN = "needs_human";
  private static final String TITLE = "title";
  private static final String TITLE_SUGGESTION = "suggested_better_title";
  private static final String DESCRIPTION_SUGGESTION = "update_description";
  private static final int OLX_TITLE_MAX_LENGTH = 70;
  // 77 characters, as the applied nail-drill title on production.
  private static final String OVERLONG_TITLE =
      "Frezarka do paznokci elektryczna 35000 obr., zestaw z frezami, pedałem i etui";
  private static final String VALID_TITLE = "Frezarka do paznokci 35000 obr. zestaw z frezami i pedałem";
  private static final String VALID_DESCRIPTION =
      "Frezarka w bardzo dobrym stanie, działa bez zarzutu. W zestawie frezy, pedał i etui.";
  private static final String NOTED_DESCRIPTION = "Frezarka w bardzo dobrym stanie. Przed publikacją warto potwierdzić,"
      + " że ta ocena jest zgodna z wybranym stanem produktu.";
  private static final int NOT_SEEN_HOURS = 72;
  private static final int FEW_VIEWS = 10;
  private static final int POSITION = 57;
  private static final int TOTAL = 966;
  private static final String POSITION_TEXT = "position " + POSITION + " of " + TOTAL;

  // The session that asks the app which provider it uses; set once, before the tests, and only read afterwards.
  private AccountPojo switchSession;

  @BeforeClass(alwaysRun = true)
  public void bringMainProfileOnline() {
    switchSession = authSteps.registerNewAccount();
    hermesMockSteps.bringMainProfileOnline(switchSession);
  }

  // Runs even when the online switch failed half-way: the probe answers may be registered all the same.
  @AfterClass(alwaysRun = true)
  public void takeMainProfileOffline() {
    hermesMockSteps.takeMainProfileOffline(switchSession);
  }

  private AccountPojo accountWithSeo() {
    AccountPojo account = authSteps.registerNewAccount();
    verdictSteps.enableListingSeo(account);
    return account;
  }

  // The valid description of the same answer is the control: it shows the agent's answer reached the app.
  @Sequential
  @Test
  public void overlongTitleProposalIsDropped() {
    AccountPojo account = accountWithSeo();
    String productId = verdictSteps.createProduct(account, ProductRequestPojo.responseSample());
    hermesMockSteps.answerSeoCopy(productId, OVERLONG_TITLE, VALID_DESCRIPTION);

    verdictSteps.verify().checkStatusIsNot(verdictSteps.analyzeAndAwait(account, productId), INFO, NEEDS_HUMAN);

    ValidatableResponse suggestions = productSteps.getSuggestions(account, productId);
    productSteps.verify()
        .hasNoSuggestionOfType(suggestions, TITLE_SUGGESTION)
        .hasOnePendingSuggestion(suggestions, DESCRIPTION_SUGGESTION, VALID_DESCRIPTION);
  }

  // The valid title of the same answer is the control.
  @Sequential
  @Test
  public void descriptionProposalWithSellerNoteIsDropped() {
    AccountPojo account = accountWithSeo();
    String productId = verdictSteps.createProduct(account, ProductRequestPojo.responseSample());
    hermesMockSteps.answerSeoCopy(productId, VALID_TITLE, NOTED_DESCRIPTION);

    verdictSteps.verify().checkStatusIsNot(verdictSteps.analyzeAndAwait(account, productId), INFO, NEEDS_HUMAN);

    ValidatableResponse suggestions = productSteps.getSuggestions(account, productId);
    productSteps.verify()
        .hasNoSuggestionOfType(suggestions, DESCRIPTION_SUGGESTION)
        .hasOnePendingSuggestion(suggestions, TITLE_SUGGESTION, VALID_TITLE);
  }

  // "Why no response?" measures the advert at organic position 57 of 966 for the product name; the next Analyze
  // sends that measurement to the agent and names it in the suggestion.
  @Sequential
  @Test
  public void titleSuggestionRestsOnTheSearchCheck() {
    AccountPojo account = accountWithSeo();
    marketplaceSteps.connectSandboxOlx(account);
    ProductRequestPojo product = ProductRequestPojo.responseSample();
    String advertId = OlxSearchPagePojo.newAdvertId();
    ProductListingPojo created = listingSteps.createOlxProductListing(account, product);
    listingSteps.markLiveOnOlx(created.listingId(), advertId, NOT_SEEN_HOURS, FEW_VIEWS);
    hermesMockSteps.answerSearchWithAdvertDeepInResults(product.name(), product.name(), advertId);
    responseSteps.verify().isEnqueued(responseSteps.requestRun(account, created.productId()));
    responseSteps.verify().isDeepInResults(responseSteps.awaitRun(account, created.productId()), product.name(),
        POSITION, TOTAL);
    String title = product.name() + " frezarka do paznokci";
    hermesMockSteps.answerSeoTitle(created.productId(), title);

    verdictSteps.analyzeAndAwait(account, created.productId());

    ValidatableResponse suggestions = productSteps.getSuggestions(account, created.productId());
    productSteps.verify()
        .hasOnePendingSuggestion(suggestions, TITLE_SUGGESTION, title)
        .suggestionDetailContains(suggestions, TITLE_SUGGESTION, "Search check of")
        .suggestionDetailContains(suggestions, TITLE_SUGGESTION, POSITION_TEXT);
    JsonPath input = hermesMockSteps.seoInput(created.productId(), 1);
    hermesMockSteps.verify()
        .seoInputCarriesQuery(input, product.name())
        .seoInputLimitsTitleTo(input, OLX_TITLE_MAX_LENGTH);
  }

  @Sequential
  @Test
  public void dismissedTitleIsNotProposedAgain() {
    AccountPojo account = accountWithSeo();
    String productId = verdictSteps.createProduct(account, ProductRequestPojo.responseSample());
    hermesMockSteps.answerSeoTitle(productId, VALID_TITLE);
    verdictSteps.analyzeAndAwait(account, productId);
    ValidatableResponse first = productSteps.getSuggestions(account, productId);
    productSteps.verify().hasOnePendingSuggestion(first, TITLE_SUGGESTION, VALID_TITLE);
    productSteps.verify().hasSucceeded(
        productSteps.dismissEvent(account, productSteps.suggestionId(first, TITLE_SUGGESTION)));

    verdictSteps.analyzeAndAwait(account, productId);

    productSteps.verify().hasNoPendingSuggestionOfType(productSteps.getSuggestions(account, productId),
        TITLE_SUGGESTION);
    hermesMockSteps.verify().seoInputRejects(hermesMockSteps.seoInput(productId, 2), TITLE, VALID_TITLE);
  }

  // Revival proposals do not depend on the workspace's listing SEO setting.
  @Sequential
  @Test
  public void revivalDropsDescriptionWithSellerNote() {
    AccountPojo account = authSteps.registerNewAccount();
    marketplaceSteps.connectSandboxOlx(account);
    ProductListingPojo expired = listingSteps.createExpiredOlxProductListing(account);
    hermesMockSteps.answerSeoCopy(expired.productId(), VALID_TITLE, NOTED_DESCRIPTION);

    listingSteps.verify().offersTitleButNoDescription(
        listingSteps.requestRevivalProposal(account, expired.listingId()), VALID_TITLE);
  }
}
