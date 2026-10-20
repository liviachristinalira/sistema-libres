const express = require("express");
const router = express.Router();
const verifyFirebaseToken = require("../middlewares/authMiddleware");
const {
  syncUser,
  getUser,
  updateUser,
  deleteUser,
} = require("../controllers/userController");
router.post("/sync", verifyFirebaseToken, syncUser);
router.get("/:id", verifyFirebaseToken, getUser);
router.put("/:id", verifyFirebaseToken, updateUser);
router.delete("/:id", verifyFirebaseToken, deleteUser);

module.exports = router;
