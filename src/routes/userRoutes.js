const express = require("express");
const router = express.Router();
const verifyFirebaseToken = require("../middlewares/authMiddleware");
const validateId = require("../middlewares/validateId");
const {
  syncUser,
  getMe,
  getUser,
  updateUser,
  deleteUser,
} = require("../controllers/userController");

router.post("/sync", verifyFirebaseToken, syncUser);
router.get("/me", verifyFirebaseToken, getMe); // precisa vir antes da '/:id'
router.get("/:id", verifyFirebaseToken, validateId, getUser);
router.put("/:id", verifyFirebaseToken, validateId, updateUser);
router.delete("/:id", verifyFirebaseToken, validateId, deleteUser);

module.exports = router;
